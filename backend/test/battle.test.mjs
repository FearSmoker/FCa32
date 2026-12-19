import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { MongoClient } from 'mongodb';
import { createApp } from '../src/app.mjs';
import { allowedSlots, costOf, draftOffers, minCostXI, normalBattleCatalog, pickMs, queueMs, reconnectMs, rolesFor, utcDay } from '../src/battle/draft.mjs';
import { allBattleCatalogs, battleTiers, canChooseBattleCatalog } from '../../frontend/src/config/battle.ts';

const localClient=createRequire(new URL('../../frontend/package.json',import.meta.url));
const {io}=localClient('socket.io-client');

test('Normal reserves Monday through Thursday for cups and rotates the five leagues on weekends',()=>{
  const leagues=['premier-league','la-liga','ligue-1','bundesliga','serie-a'];
  const weekend=[];
  for (let week=0;week<5;week++) {
    const rotation=Array.from({length:7},(_,day)=>normalBattleCatalog(utcDay(Date.UTC(2026,11,14+week*7+day)),leagues));
    assert.deepEqual(rotation.slice(0,4),['worldcup','ucl','euro','copa']);
    assert.equal(new Set(rotation.slice(4)).size,3);
    weekend.push(...rotation.slice(4));
  }
  for (const league of leagues) assert.equal(weekend.filter(item=>item===league).length,3);
});

test('battle prices rise with rating and standings reserve distinct, affordable players',()=>{
  assert.equal(costOf(99),500);
  for(let ovr=1;ovr<=99;ovr++) assert.ok(costOf(ovr)>costOf(ovr-1));
  const keeper={person:'k',cost:30,roles:['GK']};
  const versatile={person:'pair',cost:40,roles:['CB','RB']};
  const alias={...versatile,cost:60,roles:['RB']};
  const centre={person:'c',cost:50,roles:['CB']};
  const back={person:'b',cost:120,roles:['RB']};
  const pool={byRole:new Map([['GK',[keeper]],['CB',[versatile,centre]],['RB',[versatile,alias,back]]])};
  assert.equal(minCostXI(pool,['GK','CB','RB']),120);
  assert.equal(minCostXI(pool,['CB','RB'],new Set(['pair'])),170);
  const draft={open:['GK','CB','RB'].map((role,slot)=>({role,slot})),taken:new Set(),balance:120};
  assert.deepEqual(allowedSlots(pool,draft,versatile),[2]);
  assert.deepEqual(allowedSlots(pool,draft,back),[]);
  assert.deepEqual(allowedSlots(pool,{...draft,taken:new Set(['pair'])},alias),[]);
});

test('both modes alternate free and budgeted drafts independently of Fantasy competition selection',()=>{
  assert.deepEqual(battleTiers.map(tier=>tier.budget),[null,2900,null,2700,null,2350,null,2100]);
  assert.equal(canChooseBattleCatalog('fantasy','contender'),false);
  assert.equal(canChooseBattleCatalog('fantasy','challenger'),true);
  assert.equal(canChooseBattleCatalog('normal','challenger'),false);
});

test('Fantasy mixes competitions and marks another version of a picked player as taken',()=>{
  const formation='4-3-3';
  const roles=rolesFor(formation);
  const makeCard=(catalog,id,role,person=id)=>({
    id,catalog,person,cost:100,roles:[role],card:{squad_id:catalog},
  });
  const cup=roles.map((role,index)=>makeCard('worldcup','cup-'+index,role));
  const league=roles.map((role,index)=>makeCard('ucl','ucl-'+index,role,index===0?cup[0].person:undefined));
  const cards=[...cup,...league];
  const pool={
    cards,byId:new Map(cards.map(card=>[card.id,card])),
    byCatalog:Map.groupBy(cards,card=>card.catalog),
    bySquad:Map.groupBy(cards,card=>card.card.squad_id),
    byRole:new Map(roles.map(role=>[role,cards.filter(card=>card.roles.includes(role))])),
  };
  const room={id:'mixed',mode:'fantasy',budget:1100};
  const player={formation,picks:Array(11).fill(null),turn:0,catalog:allBattleCatalogs};
  const mixed=draftOffers(pool,room,player);
  assert.equal(new Set(mixed.filter(offer=>offer.slots.length).map(offer=>offer.entry.catalog)).size,2);
  player.picks[0]=cup[0].id;
  player.turn++;
  player.catalog='ucl';
  const filtered=draftOffers(pool,room,player);
  assert.ok(filtered.every(offer=>offer.entry.catalog==='ucl'));
  assert.deepEqual(filtered.find(offer=>offer.entry.id===league[0].id),{entry:league[0],slots:[],taken:true});
  const opponent={...player,picks:Array(11).fill(null),turn:0};
  assert.ok(draftOffers(pool,room,opponent).every(offer=>!offer.taken));
});

async function until(read,check) {
  for(let i=0;i<200;i++) {
    const result=read();
    if(check(result)) return result;
    await wait(40);
  }
  assert.fail('Timed out waiting for battle state: '+JSON.stringify(read())?.slice(0,800));
}

const mongoUri=process.env.FCA_TEST_MONGODB_URI;
test('signed-in battles match, reconnect, forfeit, complete with AI and settle Dcoins', {skip:!mongoUri,timeout:90000},async t=>{
  assert.match(mongoUri,/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/);
  const mongo=new MongoClient(mongoUri);
  const database=mongo.db('fca_battle_'+Date.now());
  const messages=[];
  let clock=Date.parse('2026-12-19T11:00:00Z');
  const server=createApp({statePath:':memory:',clock:()=>clock,recapOptions:{mongoUri:'',redisUrl:''},
    communityOptions:{database,publicOrigin:'http://127.0.0.1',resendKey:'fixture',sender:'test@example.test',
      fetcher:async (_,options)=>{messages.push(JSON.parse(options.body));return {ok:true,status:200};}}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const sockets=new Set();
  t.after(async ()=>{
    for(const socket of sockets) socket.close();
    await new Promise(resolve=>server.close(resolve));
    await database.dropDatabase();
    await mongo.close();
  });
  async function signIn(email) {
    const post=(path,body,cookie)=>fetch(origin+'/api/v1/account'+path,{method:'POST',
      headers:{Authorization:'Bearer '+email.padEnd(64,'_').replaceAll(/[@.]/g,'_'),'Content-Type':'application/json',
        ...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
    assert.equal((await post('/sign-in',{email})).status,202);
    const url=URL.parse(messages.at(-1).text.split('\n').at(-1));
    const auth=await post('/sign-in/confirm',{token:new URLSearchParams(url.hash.slice(1)).get('sign-in')});
    assert.equal(auth.status,200);
    return auth.headers.get('Set-Cookie').split(';')[0];
  }
  function connect(cookie,transport='websocket') {
    const link={state:null};
    link.socket=io(origin,{path:'/api/v1/battle/socket',transports:[transport],extraHeaders:cookie?{Cookie:cookie}:{},reconnection:false});
    sockets.add(link.socket);
    link.socket.on('battle:state',state=>{link.state=state;});
    link.send=(action,fields={})=>link.socket.timeout(8000).emitWithAck('battle:command',{action,...fields});
    return link;
  }
  const guest=connect();
  const [blocked]=await once(guest.socket,'connect_error');
  assert.match(blocked.message,/Sign in/);
  let aCookie=await signIn('one@example.test'), bCookie=await signIn('two@example.test');
  let a=connect(aCookie);
  let b=connect(bCookie,'polling');
  await until(()=>a.state,s=>s?.balance===100);
  await until(()=>b.state,s=>s?.balance===100);
  const normal={mode:'normal',tier:'kickoff',difficulty:'classic'};
  assert.deepEqual(await a.send('join',normal),{ok:true});
  assert.equal(a.state.balance,75);
  assert.deepEqual(await a.send('join',normal),{ok:true});
  assert.equal(a.state.balance,75);
  assert.deepEqual(await b.send('join',normal),{ok:true});
  await until(()=>a.state,s=>s?.room?.phase==='draft');
  assert.equal(a.state.room.id,b.state.room.id);
  assert.equal(a.state.room.normal,b.state.room.normal);
  const initialDeadline=a.state.room.you.pickDeadline;
  const initialFormation=b.state.room.you.formation;
  assert.deepEqual(await a.send('formation',{roomId:a.state.room.id,turn:0,formation:'3-5-2'}),{ok:true});
  assert.equal(a.state.room.you.formation,'3-5-2');
  assert.equal(a.state.room.you.roles.filter(role=>role==='CB').length,3);
  assert.equal(a.state.room.you.pickDeadline,initialDeadline);
  assert.equal(b.state.room.you.formation,initialFormation);
  const original=a.state.room.offers.find(offer=>offer.slots.length);
  assert.equal(original.cost,undefined);
  const firstRoll={roomId:a.state.room.id,turn:0,catalog:a.state.room.catalog,rollIndex:a.state.room.you.rollIndex};
  assert.deepEqual(await a.send('roll',firstRoll),{ok:true});
  assert.equal((await a.send('pick',{...firstRoll,cardId:original.id,slot:original.slots[0]})).ok,false);
  const first=a.state.room.offers.find(offer=>offer.slots.length);
  const pick={...firstRoll,rollIndex:a.state.room.you.rollIndex,cardId:first.id,slot:first.slots[0]};
  assert.deepEqual(await a.send('pick',pick),{ok:true});
  assert.equal((await a.send('pick',pick)).ok,false);
  assert.equal((await a.send('formation',{roomId:a.state.room.id,turn:1,formation:'4-4-2'})).ok,false);
  clock+=pickMs-1;
  await wait(300);
  assert.equal(a.state.room.you.turn,1);
  assert.equal(b.state.room.you.turn,0);
  clock+=2;
  await until(()=>a.state,s=>s?.room?.you.turn===2);
  await until(()=>b.state,s=>s?.room?.you.turn===1);
  a.socket.close();
  await until(()=>b.state,s=>s?.room?.opponent.reconnectUntil);
  const firstWindow=b.state.room.opponent.reconnectUntil;
  clock=firstWindow-1000;
  a=connect(aCookie);
  await until(()=>a.state,s=>s?.room?.you.turn===2&&!s.room.pausedAt);
  a.socket.close();
  await until(()=>b.state,s=>s?.room?.opponent.reconnectUntil);
  clock+=reconnectMs+10;
  await until(()=>b.state,s=>s?.room?.phase==='complete');
  assert.equal(b.state.room.winnerId,b.state.room.you.id);
  assert.equal(b.state.balance,125);
  const winnerId=b.state.room.you.id;
  assert.deepEqual(await b.send('sync'),{ok:true});
  assert.equal(b.state.balance,125);

  const top=battleTiers.at(-1);
  assert.equal(battleTiers.length,8);
  assert.equal(top.fantasy,14_000);
  for(const [index,tier] of battleTiers.entries()) {
    assert.ok(tier.fantasy>tier.normal);
    if (index) {
      assert.ok(tier.normal>battleTiers[index-1].normal);
      assert.ok(tier.fantasy>battleTiers[index-1].fantasy);
    }
  }
  const fantasy={mode:'fantasy',tier:top.id,difficulty:'from_memory'};
  b.socket.close();
  // Accrue the higher entry fee. The test accounts need fresh sessions after the calendar jump.
  clock+=140*86_400_000;
  aCookie=await signIn('one@example.test');
  bCookie=await signIn('two@example.test');
  b=connect(bCookie);
  await until(()=>b.state,s=>s?.balance>=top.fantasy);
  const fantasyBalance=b.state.balance;
  assert.deepEqual(await b.send('join',fantasy),{ok:true});
  clock+=queueMs-1;
  await wait(300);
  assert.ok(b.state.queue);
  clock+=2;
  await until(()=>b.state,s=>s?.room?.opponent.bot);
  assert.equal(b.state.balance,fantasyBalance-top.fantasy);
  const aiRoomId=b.state.room.id;
  assert.equal(b.state.room.catalog,allBattleCatalogs);
  assert.deepEqual(await b.send('formation',{roomId:aiRoomId,turn:0,formation:'5-3-2'}),{ok:true});
  assert.equal(b.state.room.you.formation,'5-3-2');
  assert.equal(b.state.room.offers[0].ovr,undefined);
  assert.ok(b.state.catalogs.length>=9);
  const initialOffers=b.state.room.offers.filter(offer=>offer.slots.length);
  assert.ok(initialOffers.every(offer=>Number.isInteger(offer.cost)));
  assert.equal(new Set(initialOffers.map(offer=>offer.catalog)).size,b.state.catalogs.length);
  const otherCatalog=initialOffers[0].catalog;
  assert.deepEqual(await b.send('catalog',{roomId:aiRoomId,turn:0,catalog:otherCatalog}),{ok:true});
  assert.equal(b.state.room.catalog,otherCatalog);
  assert.ok(b.state.room.offers.every(offer=>offer.catalog===otherCatalog));
  assert.deepEqual(await b.send('catalog',{roomId:aiRoomId,turn:0,catalog:allBattleCatalogs}),{ok:true});
  const pickedCatalogs=new Set();
  const pickedPeople=new Set();
  for(let i=0;i<11;i++){
    const room=b.state.room;
    const offers=room.offers.filter(item=>item.slots.length);
    const offer=offers.find(item=>!pickedCatalogs.has(item.catalog))??offers[0];
    assert.ok(offer);
    assert.ok(!pickedPeople.has(offer.person));
    pickedCatalogs.add(offer.catalog);
    pickedPeople.add(offer.person);
    assert.deepEqual(await b.send('pick',{roomId:aiRoomId,turn:i,catalog:room.catalog,
      rollIndex:room.you.rollIndex,cardId:offer.id,slot:offer.slots[0]}),{ok:true});
    clock+=2500;
    await until(()=>b.state,s=>s?.room?.opponent.turn===i+1);
  }
  assert.ok(pickedCatalogs.size>=5);
  assert.equal(pickedPeople.size,11);
  await until(()=>b.state,s=>s?.room?.phase==='match');
  const response=await b.send('replay',{roomId:aiRoomId});
  assert.equal(response.replay.matchId,aiRoomId);
  assert.ok(response.replay.events.length);
  assert.equal(response.replay.pitch.home.lineup.length,11);
  assert.equal(response.replay.pitch.away.lineup.length,11);
  const matchEndsAt=b.state.room.matchEndsAt;
  b.socket.close();
  await wait(200);
  clock+=4000;
  b=connect(bCookie);
  await until(()=>b.state,s=>s?.room?.phase==='match'&&!s.room.pausedAt);
  assert.equal(b.state.room.matchEndsAt,matchEndsAt+4000);
  clock=b.state.room.matchEndsAt+1;
  await until(()=>b.state,s=>s?.room?.phase==='complete');
  assert.equal(b.state.balance,fantasyBalance+(b.state.room.winnerId===winnerId?top.fantasy:-top.fantasy));
  clock=Date.parse(utcDay(clock)+'T00:00:00Z')+86400000;
  const oldBalance=b.state.balance;
  await until(()=>b.state,s=>s?.balance===oldBalance+100);
  assert.deepEqual(await b.send('join',normal),{ok:true});
  assert.equal(b.state.balance,oldBalance+75);
  assert.deepEqual(await b.send('cancel'),{ok:true});
  assert.equal(b.state.balance,oldBalance+100);
  assert.deepEqual(await b.send('cancel'),{ok:true});
  assert.equal(b.state.balance,oldBalance+100);
  b.socket.close();
  clock+=3*86_400_000;
  b=connect(bCookie);
  await until(()=>b.state,s=>s?.balance===oldBalance+400);

  clock=Date.parse(utcDay(clock)+'T23:59:58Z');
  assert.deepEqual(await b.send('join',normal),{ok:true});
  const previousCatalog=b.state.normal;
  const waitingDeadline=b.state.queue.endsAt;
  clock+=3000;
  a=connect(aCookie);
  await until(()=>a.state,s=>s?.normal&&s.normal!==previousCatalog);
  await until(()=>b.state,s=>s?.normal===a.state.normal);
  assert.equal(b.state.queue.endsAt,waitingDeadline);
  const aBalance=a.state.balance, bBalance=b.state.balance+25;
  assert.deepEqual(await a.send('join',normal),{ok:true});
  await until(()=>b.state,s=>s?.room?.phase==='draft');
  assert.equal(a.state.room.id,b.state.room.id);
  assert.equal(a.state.room.normal,a.state.normal);
  assert.equal(b.state.room.normal,b.state.normal);
  a.socket.close();
  await until(()=>b.state,s=>s?.room?.opponent.reconnectUntil);
  b.socket.close();
  await wait(200);
  clock+=reconnectMs+1;
  a=connect(aCookie);
  b=connect(bCookie);
  await until(()=>a.state,s=>s?.room?.phase==='complete');
  await until(()=>b.state,s=>s?.room?.phase==='complete');
  assert.equal(a.state.room.winnerId,null);
  assert.equal(b.state.room.winnerId,null);
  assert.equal(a.state.balance,aBalance);
  assert.equal(b.state.balance,bBalance);

  const randomFantasy={mode:'fantasy',tier:'kickoff',difficulty:'classic'};
  assert.deepEqual(await a.send('join',randomFantasy),{ok:true});
  assert.deepEqual(await b.send('join',randomFantasy),{ok:true});
  await until(()=>a.state,s=>s?.room?.phase==='draft');
  const lowerRoom=a.state.room;
  assert.equal(lowerRoom.budget,null);
  assert.equal(lowerRoom.catalog,allBattleCatalogs);
  assert.ok(lowerRoom.offers.every(offer=>offer.cost===undefined));
  assert.equal((await a.send('catalog',{roomId:lowerRoom.id,turn:0,catalog:'worldcup'})).ok,false);
  assert.deepEqual(await a.send('roll',{roomId:lowerRoom.id,turn:0,catalog:allBattleCatalogs,rollIndex:0}),{ok:true});
  assert.equal(a.state.room.catalog,allBattleCatalogs);
  assert.equal(new Set(a.state.room.offers.filter(offer=>offer.slots.length).map(offer=>offer.catalog)).size,a.state.catalogs.length);
});
