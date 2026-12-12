import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { MongoClient, MongoServerSelectionError } from 'mongodb';
import { createCupRecaps } from '../src/db/cupRecaps.mjs';

test('a transient MongoDB startup timeout retries before the next refresh and mirrors the local recap',
  { timeout: 6000 }, async t => {
    const db = new DatabaseSync(':memory:');
    const connected = Promise.withResolvers();
    const clients = [];
    const mirrored = [];
    const indexes = [];
    t.mock.method(MongoClient.prototype, 'connect', async function () {
      clients.push(this);
      if (clients.length === 1) throw new MongoServerSelectionError('Simulated startup timeout');
      return this;
    });
    t.mock.method(MongoClient.prototype, 'db', () => ({
      collection: () => ({
        async createIndex(keys) { indexes.push(keys); },
        async bulkWrite(batch) { mirrored.push(...batch); },
        find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }),
      }),
    }));
    t.mock.method(console, 'log', message => {
      if (message === 'Cup recaps: MongoDB connected.') connected.resolve();
    });
    const warn = t.mock.method(console, 'warn', () => {});
    const recaps = createCupRecaps(db, {
      mongoUri: 'mongodb://127.0.0.1:27017', redisUrl: '', refreshMs: 30_000, logConnections: true,
    });
    t.after(() => {
      recaps.close();
      db.close();
    });
    recaps.record({
      engine: { competition: 'worldcup', start: 'full', rounds: [{ matches: [{ homeGoals: 2, awayGoals: 1 }] }] },
      members: [{}],
      completedAt: new Date().toISOString(),
    });
    const [local] = recaps.list();
    assert.equal(local.goals, 3);
    await connected.promise;
    assert.equal(clients.length, 2);
    assert.equal(clients[0], clients[1]);
    assert.equal(warn.mock.callCount(), 0);
    assert.equal(indexes.length, 2);
    assert.equal(mirrored.length, 1);
    assert.equal(mirrored[0].updateOne.filter._id, local.id);
    assert.equal(db.prepare('SELECT mirrored FROM cup_recaps WHERE id=?').get(local.id).mirrored, 1);
  });
