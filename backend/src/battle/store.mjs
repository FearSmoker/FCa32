export function battleStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS battle_wallets (user TEXT PRIMARY KEY, balance INTEGER NOT NULL CHECK(balance>=0));
    CREATE TABLE IF NOT EXISTS battle_wallet_grants (user TEXT PRIMARY KEY, day TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS battle_ledger (id TEXT PRIMARY KEY, user TEXT NOT NULL, delta INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS battle_queue (user TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS battle_rooms (id TEXT PRIMARY KEY, phase TEXT NOT NULL, data TEXT NOT NULL, replay TEXT);
    CREATE TABLE IF NOT EXISTS battle_members (user TEXT PRIMARY KEY, room TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS active_battle_rooms ON battle_rooms(phase);
  `);
  const balance=db.prepare('SELECT balance FROM battle_wallets WHERE user=?');
  const entry=db.prepare('INSERT OR IGNORE INTO battle_ledger VALUES (?,?,?)');
  const zero=db.prepare('INSERT OR IGNORE INTO battle_wallets VALUES (?,0)');
  const update=db.prepare('UPDATE battle_wallets SET balance=balance+? WHERE user=?');
  const grantDay=db.prepare('SELECT day FROM battle_wallet_grants WHERE user=?');
  const grantUpdate=db.prepare(`
    INSERT INTO battle_wallet_grants VALUES (?,?)
    ON CONFLICT(user) DO UPDATE SET day=excluded.day
  `);
  const saveQueue=db.prepare(`
    INSERT INTO battle_queue VALUES (?,?)
    ON CONFLICT(user) DO UPDATE SET data=excluded.data
  `);
  const removeQueue=db.prepare('DELETE FROM battle_queue WHERE user=?');
  const saveRoom=db.prepare(`
    INSERT INTO battle_rooms(id,phase,data) VALUES (?,?,?)
    ON CONFLICT(id) DO UPDATE SET phase=excluded.phase,data=excluded.data
  `);
  const saveMember=db.prepare('INSERT OR REPLACE INTO battle_members VALUES (?,?)');
  const member=db.prepare('SELECT room FROM battle_members WHERE user=?');
  const getRoom=db.prepare('SELECT data FROM battle_rooms WHERE id=?');
  const saveReplay=db.prepare('UPDATE battle_rooms SET replay=? WHERE id=?');
  const readReplay=db.prepare('SELECT replay FROM battle_rooms WHERE id=?');
  const queue=db.prepare('SELECT data FROM battle_queue').all().map(item=>JSON.parse(item.data));
  const rooms=db.prepare("SELECT data FROM battle_rooms WHERE phase<>'complete'").all().map(item=>JSON.parse(item.data));
  return {
    queue,rooms,
    balance:user=>balance.get(user)?.balance??0,
    grantDay:user=>grantDay.get(user)?.day,
    markGrant:(user,day)=>grantUpdate.run(user,day),
    post(id,user,delta) {
      if (!entry.run(id,user,delta).changes) return;
      zero.run(user);
      update.run(delta,user);
    },
    enqueue:ticket=>saveQueue.run(ticket.id,JSON.stringify(ticket)),
    dequeue:user=>removeQueue.run(user),
    room:id=>JSON.parse(getRoom.get(id)?.data??'null'),
    roomFor:user=>{
      const id=member.get(user)?.room;
      return id?JSON.parse(getRoom.get(id).data):undefined;
    },
    save(room) { saveRoom.run(room.id,room.phase,JSON.stringify(room)); },
    members(room) {
      for (const player of room.players) if (!player.bot) saveMember.run(player.id,room.id);
    },
    saveReplay:(id,replay)=>saveReplay.run(JSON.stringify(replay),id),
    replay:id=>JSON.parse(readReplay.get(id)?.replay??'null'),
  };
}
