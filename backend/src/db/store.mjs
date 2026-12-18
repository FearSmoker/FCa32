import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';
import { errors, fail } from '../middleware/request.mjs';

const REPLAY_CACHE_MS=120_000;
export const decode=row=>row?JSON.parse(row.data):null;

export class Store {
  constructor(path,clock) {
    if(path!==':memory:') {
      mkdirSync(dirname(path),{recursive:true,mode:0o700});
      closeSync(openSync(path,'a',0o600));
    }
    this.db=new DatabaseSync(path);
    this.clock=clock;
    this.replayCache=new Map();
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,owner TEXT NOT NULL,created TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS completed_drafts_by_date ON sessions(created)
        WHERE json_array_length(data,'$.draftedPlayerIds')=11;
      CREATE INDEX IF NOT EXISTS daily_completed_sessions ON sessions(json_extract(data,'$.dailyChallengeId'))
        WHERE json_extract(data,'$.status')='completed';
      CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tournaments(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS stickers(session TEXT PRIMARY KEY,owner TEXT NOT NULL,comp TEXT NOT NULL,team TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS owner_album ON stickers(owner,comp,team);
      CREATE TABLE IF NOT EXISTS disputes(id TEXT PRIMARY KEY,owner TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS draft_numbers(number INTEGER PRIMARY KEY AUTOINCREMENT,session TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS tournament_versions(id TEXT PRIMARY KEY,revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS playback_views(session TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS room_deadlines ON rooms(json_extract(data,'$.turnDeadline'))
        WHERE json_extract(data,'$.status')='drafting';
      INSERT INTO draft_numbers(session)
        SELECT id FROM sessions WHERE id NOT IN (SELECT session FROM draft_numbers) ORDER BY created,id;
      INSERT INTO tournament_versions(id,revision)
        SELECT id,json_extract(data,'$.revision') FROM tournaments WHERE id NOT IN (SELECT id FROM tournament_versions);
    `);
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {const result=fn();this.db.exec('COMMIT');return result;}
    catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  session(id,owner) {
    const row=this.db.prepare('SELECT data FROM sessions WHERE id=? AND owner=?').get(id,owner);
    if(!row) fail(404,errors.notFound,'Draft session was not found.');
    const draft=decode(row);
    draft.draftRevision??=0;
    draft.seedNumber??=this.seedNumber(id);
    return draft;
  }
  memberDraft(id) {
    return this.db.prepare(`SELECT json_extract(data,'$.teamName') teamName,
      json_extract(data,'$.telemetry.filledCount') filled,
      json_array_length(data,'$.freeSquads') shortlistSize,
      coalesce(json_extract(data,'$.draftRevision'),0) revision FROM sessions WHERE id=?`).get(id);
  }
  save(s,owner) {
    if(!s.seedNumber) {
      this.db.prepare('INSERT INTO draft_numbers(session) VALUES(?) ON CONFLICT(session) DO NOTHING').run(s.sessionId);
      s.seedNumber=this.seedNumber(s.sessionId);
    }
    this.db.prepare(`INSERT INTO sessions VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data`).run(s.sessionId,owner,s.createdAt,JSON.stringify(s));
  }
  seedNumber(id) {return this.db.prepare('SELECT number FROM draft_numbers WHERE session=?').get(id)?.number;}
  removeDraft(id) {
    this.db.prepare('DELETE FROM sessions WHERE id=?').run(id);
    this.db.prepare('DELETE FROM draft_numbers WHERE session=?').run(id);
    this.db.prepare('DELETE FROM playback_views WHERE session=?').run(id);
  }
  playbackView(id) {return decode(this.db.prepare('SELECT data FROM playback_views WHERE session=?').get(id));}
  savePlaybackView(id,view) {
    this.db.prepare('INSERT OR REPLACE INTO playback_views VALUES(?,?)').run(id,JSON.stringify(view));
  }
  room(code) {return decode(this.db.prepare('SELECT data FROM rooms WHERE code=?').get(code));}
  saveRoom(room) {
    room.roomRevision=(room.roomRevision??0)+1;
    this.db.prepare('INSERT OR REPLACE INTO rooms VALUES(?,?)').run(room.roomCode,JSON.stringify(room));
  }
  tournament(id,cache=false) {
    const time=this.clock();
    const version=cache?this.db.prepare('SELECT revision FROM tournament_versions WHERE id=?').get(id)?.revision:undefined;
    const hit=this.replayCache.get(id);
    if(cache&&version!==undefined&&hit?.value.revision===version&&hit.expiresAt>time) return hit.value;
    const value=decode(this.db.prepare('SELECT data FROM tournaments WHERE id=?').get(id));
    if(cache&&value) {
      this.replayCache.delete(id);
      if(this.replayCache.size>=12) this.replayCache.delete(this.replayCache.keys().next().value);
      this.replayCache.set(id,{value,expiresAt:time+REPLAY_CACHE_MS});
    }
    return value;
  }
  saveTournament(t) {
    this.db.prepare('INSERT OR REPLACE INTO tournaments VALUES(?,?)').run(t.id,JSON.stringify(t));
    this.db.prepare('INSERT OR REPLACE INTO tournament_versions VALUES(?,?)').run(t.id,t.revision);
    this.replayCache.delete(t.id);
  }
  removeTournament(id) {
    this.db.prepare('DELETE FROM tournaments WHERE id=?').run(id);
    this.db.prepare('DELETE FROM tournament_versions WHERE id=?').run(id);
    this.replayCache.delete(id);
  }
  expiredRooms(time) {
    return this.db.prepare(`SELECT code FROM rooms
      WHERE json_extract(data,'$.status')='drafting' AND json_extract(data,'$.turnDeadline')<=?`).all(time);
  }
}
