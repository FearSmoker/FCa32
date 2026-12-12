import { randomUUID } from 'node:crypto';
import { createClient } from '@redis/client';
import { MongoClient } from 'mongodb';
import { validStart } from '../game/tournament.mjs';

const retentionMs = 30 * 24 * 60 * 60 * 1000;
const feedSize = 6;
const mongoRetryDelays = [1000, 2000, 4000, 8000, 16_000];

function recentRows(rows, cutoff) {
  const unique = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const { id, competition, start, managers, matches, goals, completedAt } = row;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) continue;
    if (!['ucl', 'worldcup'].includes(competition) || !validStart(competition, start)) continue;
    if (!Number.isInteger(managers) || managers < 1 || managers > 8) continue;
    if (!Number.isInteger(matches) || matches < 1 || matches > 200) continue;
    if (!Number.isInteger(goals) || goals < 0 || goals > 10_000) continue;
    if (typeof completedAt !== 'string' || completedAt.length !== 24 ||
        !(Date.parse(completedAt) >= cutoff)) continue;
    unique.set(id, { id, competition, start, managers, matches, goals, completedAt });
  }
  return [...unique.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt) ||
    a.id.localeCompare(b.id)).slice(0, feedSize);
}

export function createCupRecaps(db, {
  mongoUri = process.env.FCA_MONGODB_URI,
  mongoDatabase = process.env.FCA_MONGODB_DB || 'fca32',
  redisUrl = process.env.FCA_REDIS_URL,
  refreshMs = 30_000,
  logConnections = false,
} = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cup_recaps (
      id TEXT PRIMARY KEY, completed TEXT NOT NULL, data TEXT NOT NULL, mirrored INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS newest_cup_recaps ON cup_recaps(completed DESC);
    CREATE INDEX IF NOT EXISTS pending_cup_recaps ON cup_recaps(completed) WHERE mirrored=0;
  `);
  const insert = db.prepare('INSERT INTO cup_recaps (id, completed, data) VALUES (?, ?, ?)');
  const local = db.prepare('SELECT data FROM cup_recaps WHERE completed>=? ORDER BY completed DESC, id LIMIT ?');
  const pending = db.prepare('SELECT data FROM cup_recaps WHERE mirrored=0 AND completed>=? ORDER BY completed LIMIT 100');
  const mark = db.prepare('UPDATE cup_recaps SET mirrored=1 WHERE id IN (SELECT value FROM json_each(?))');
  const prune = db.prepare('DELETE FROM cup_recaps WHERE completed<?');
  const cacheKey = `fca32:${mongoDatabase}:recent-cups:v1`;
  const serviceStatus = new Map();
  let mongo, collection, redis, timer;
  let supplemental = [];
  let closed = false;
  let prunedAt = 0;
  let mongoFailures = 0;

  function list() {
    const cutoff = Date.now() - retentionMs;
    const recent = local.all(new Date(cutoff).toISOString(), feedSize).map(row => JSON.parse(row.data));
    return recentRows([...supplemental, ...recent], cutoff);
  }

  async function optional(service, operation) {
    try {
      const result = await operation();
      if (!closed && logConnections && service !== 'background refresh' && serviceStatus.get(service) !== true) {
        console.log(`Cup recaps: ${service} connected.`);
      }
      if (service === 'MongoDB') mongoFailures = 0;
      serviceStatus.set(service, true);
      return result;
    } catch {
      if (service === 'MongoDB') {
        mongoFailures++;
        // Give a cold DNS, TLS, or authentication handshake a retry before reporting an outage.
        if (mongoFailures === 1 && !serviceStatus.has(service)) return null;
      }
      if (service === 'Redis') {
        if (redis?.isOpen) redis.destroy();
        redis = undefined;
      }
      if (!closed && serviceStatus.get(service) !== false) {
        console.warn(`Cup recaps: ${service} unavailable. Local results remain available.`);
        serviceStatus.set(service, false);
      }
      return null;
    }
  }

  async function redisConnection() {
    if (!redis) {
      redis = createClient({
        url: redisUrl, disableOfflineQueue: true,
        socket: { connectTimeout: 1200, socketTimeout: 45_000, reconnectStrategy: false },
      });
      redis.on('error', () => {});
    }
    if (!redis.isOpen) await redis.connect();
    return redis.withCommandOptions({ timeout: 1200, rejectInFlight: true });
  }

  async function syncMongo(cutoff, cachedFeed) {
    if (!mongo) mongo = new MongoClient(mongoUri, {
      maxPoolSize: 2, serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000,
      socketTimeoutMS: 10_000, waitQueueTimeoutMS: 4000, retryReads: false, retryWrites: false,
    });
    if (!collection) {
      await mongo.connect();
      if (closed) return null;
      const recaps = mongo.db(mongoDatabase).collection('cup_recaps');
      await recaps.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await recaps.createIndex({ completedAt: -1, _id: 1 });
      collection = recaps;
    }
    if (closed) return null;
    const batch = pending.all(cutoff).map(row => JSON.parse(row.data));
    if (batch.length) {
      await collection.bulkWrite(batch.map(({ id, ...recap }) => ({
        updateOne: {
          filter: { _id: id },
          update: { $setOnInsert: { ...recap, expiresAt: new Date(Date.parse(recap.completedAt) + retentionMs) } },
          upsert: true,
        },
      })), { ordered: false });
      if (!closed) mark.run(JSON.stringify(batch.map(row => row.id)));
    }
    const cached = await cachedFeed;
    if (closed || (cached !== null && !batch.length)) return null;
    const rows = await collection.find({ completedAt: { $gte: cutoff } }, {
      projection: { _id: 1, competition: 1, start: 1, managers: 1, matches: 1, goals: 1, completedAt: 1 },
    }).sort({ completedAt: -1, _id: 1 }).limit(feedSize).toArray();
    return rows.map(({ _id, ...row }) => ({ id: _id, ...row }));
  }

  async function refresh() {
    const now = Date.now();
    const cutoff = new Date(now - retentionMs).toISOString();
    if (now - prunedAt > 60 * 60 * 1000) {
      prune.run(cutoff);
      prunedAt = now;
    }
    const cachedFeed = redisUrl ? optional('Redis', async () => {
      const value = await (await redisConnection()).get(cacheKey);
      if (value === null) return null;
      if (value.length > 8192) throw new Error('Invalid cached feed');
      const rows = JSON.parse(value);
      if (!Array.isArray(rows)) throw new Error('Invalid cached feed');
      return recentRows(rows, now - retentionMs);
    }) : Promise.resolve(null);
    const remoteFeed = mongoUri ? optional('MongoDB', () => syncMongo(cutoff, cachedFeed)) : null;
    const cached = await cachedFeed;
    if (!closed && cached) supplemental = recentRows([...supplemental, ...cached], now - retentionMs);
    const remote = await remoteFeed;
    if (closed) return;
    if (remote) supplemental = recentRows([...supplemental, ...remote], now - retentionMs);
    const feed = list();
    if (redisUrl && JSON.stringify(feed) !== JSON.stringify(cached)) {
      await optional('Redis', async () => (await redisConnection()).set(cacheKey, JSON.stringify(feed), { expiration: { type: 'EX', value: 75 } }));
    }
  }

  function schedule(delay) {
    timer = setTimeout(async () => {
      await optional('background refresh', refresh);
      if (!closed) schedule(Math.min(refreshMs, mongoRetryDelays[mongoFailures - 1] ?? refreshMs));
    }, delay).unref();
  }
  schedule(0);

  return {
    list,
    record({ engine, members, completedAt }) {
      const fixtures = engine.rounds.flatMap(round => round.matches);
      const recap = {
        id: randomUUID(), competition: engine.competition, start: engine.start, managers: members.length,
        matches: fixtures.length, goals: fixtures.reduce((sum, match) => sum + match.homeGoals + match.awayGoals, 0),
        completedAt,
      };
      insert.run(recap.id, completedAt, JSON.stringify(recap));
    },
    close() {
      closed = true;
      clearTimeout(timer);
      if (redis?.isOpen) redis.destroy();
      void mongo?.close().catch(() => {});
    },
  };
}
