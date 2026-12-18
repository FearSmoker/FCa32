import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../src/app.mjs';
import { FORMATIONS, getCupChallenge } from '../../frontend/src/config/brand.ts';
import { assignRoles, playsRole } from '../src/game/positions.mjs';
import { buildShowcaseLineup } from '../../frontend/src/config/showcaseLineup.ts';
import { tacticsEngineVersion } from '../src/game/engine/football-engine.mjs';
import { cupFinish } from '../src/game/tournament.mjs';

const token=()=>randomBytes(32).toString('hex');
const anonymous=token(),human1=token(),human2=token();
let origin;
async function request(owner,path,method='GET',body,headers={}) {
  const result=await fetch(origin+'/api/v1'+path,{method,headers:{
    Authorization:'Bearer '+owner,'Content-Type':'application/json',...headers,
  },...(body?{body:JSON.stringify(body)}:{})});
  return {status:result.status,data:await result.json(),headers:result.headers};
}
async function get(owner,path,method,body) {
  const result=await request(owner,path,method,body);
  assert.ok(result.status<300,JSON.stringify({path,...result.data}));
  return result.data;
}
const create=(owner,start,competition='ucl')=>get(owner,'/friends/rooms','POST',{
  roomName:'Saturday cup',competition,start,pickSeconds:20,password:'league pass',
});
const enter=(owner,c)=>get(owner,`/friends/rooms/${c}/join`,'POST',{password:'league pass'});

test('cup challenge badges require the exact unbeaten title-winning record',()=>{
  const worldCup={competition:'worldcup',wins:8,draws:0,losses:0,isChampion:true};
  const ucl={...worldCup,competition:'ucl',wins:15};
  assert.deepEqual(getCupChallenge(worldCup),{target:'8-0',passed:true});
  assert.deepEqual(getCupChallenge(ucl),{target:'15-0',passed:true});
  assert.equal(getCupChallenge({...worldCup,wins:7}).passed,false);
  assert.equal(getCupChallenge({...ucl,wins:17}).passed,false);
  assert.equal(getCupChallenge({...ucl,draws:1}).passed,false);
  assert.equal(getCupChallenge({...ucl,losses:1}).passed,false);
  assert.equal(getCupChallenge({...ucl,isChampion:false}).passed,false);
  assert.equal(getCupChallenge({...ucl,leagueId:'premier-league'}),null);
});

test('cup finishes use the last stage actually played and the result of the third-place match',()=>{
  for(const [stage,finish] of Object.entries({GROUP:'Group Stage',R32:'Round of 32',R16:'Round of 16',
    QF:'Quarter-finals',SF:'Semi-finals',THIRD:'Semi-finals (4th)',FINAL:'Runner-up'})) {
    const engine={competition:'worldcup',championId:'other',rounds:[{matches:[{homeId:'xi',awayId:'other',stageId:stage}]}]};
    assert.equal(cupFinish(engine,'xi'),finish);
    if(stage==='THIRD') assert.equal(cupFinish({...engine,thirdPlaceId:'xi'},'xi'),'Semi-finals (3rd)');
    if(stage==='FINAL') assert.equal(cupFinish({...engine,championId:'xi'},'xi'),'Champions');
  }
});

async function rollTurn(owner,path) {
  const waiting=await get(owner,path);
  assert.equal(waiting.currentDraw,null);
  return get(owner,path+'/roll','POST',{rerollKind:'initial',revision:waiting.draftRevision});
}
async function draft(owner,id) {
  let draft=await get(owner,`/sessions/${id}`);
  while(draft.draftedPlayerIds.length<11) {
    const s=await get(owner,`/sessions/${id}/roll`,'POST',{rerollKind:'initial',revision:draft.draftRevision});
    const card=s.currentDraw.cards.find(c=>s.currentDraw.eligibleSlotIndicesByCard[c.card_id]?.length);
    assert.ok(card);
    const slotIndex=s.currentDraw.eligibleSlotIndicesByCard[card.card_id][0];
    draft=await get(owner,`/sessions/${id}/picks`,'POST',{cardId:card.card_id,slotIndex,revision:s.draftRevision});
  }
  return draft;
}

test('Global XI completion follows the saved result, participant, and UTC challenge date',async t=>{
  let clock=Date.parse('2026-12-18T23:55:00Z');
  const server=createApp({statePath:':memory:',clock:()=>clock,
    recapOptions:{mongoUri:'',redisUrl:''},communityOptions:{mongoUri:''}});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const player=token(), spectator=token();
  const challenge=async owner=>(await get(owner,'/bootstrap')).dailyChallenges.worldcup;
  const today=await challenge(player);
  assert.equal(today.title,'Global XI');
  assert.equal(today.playedCount,0);
  assert.equal(today.completedSessionId,undefined);
  const startBody={competition:'worldcup',mode:'daily',dailyChallengeId:today.challengeId};
  const started=await get(player,'/sessions','POST',startBody);
  const path='/sessions/'+started.sessionId;
  const lineup=await draft(player,started.sessionId);
  const drafted=await challenge(player);
  assert.equal(drafted.playedCount,0);
  assert.equal(drafted.completedSessionId,undefined);
  const kickoff=await get(player,path+'/simulate/start','POST',{revision:lineup.draftRevision});
  const done=await get(player,path+'/simulate/advance','POST',{action:'skip_to_end',revision:kickoff.revision});
  assert.equal(done.phase,'completed');
  const wonTie=done.knockoutBracket.some(tie=>tie.roundCode!=='THIRD'&&
    (tie.winnerSide==='home'?tie.homeId:tie.awayId)===started.sessionId);
  const result=await challenge(player);
  assert.equal(result.completedSessionId,started.sessionId);
  assert.equal(result.bonusAchieved,wonTie);
  assert.equal(result.playedCount,1);
  assert.equal((await get(player,path+'/sticker')).stickerId,started.sessionId);
  assert.equal((await challenge(spectator)).completedSessionId,undefined);
  assert.equal((await challenge(spectator)).playedCount,1);
  assert.equal((await request(player,'/sessions','POST',startBody)).data.code,'DAILY_COMPLETED');
  await get(player,'/sessions','POST',{competition:'worldcup',mode:'standard'});
  assert.equal((await challenge(player)).completedSessionId,started.sessionId);
  clock=Date.parse('2026-12-19T00:00:00Z');
  const tomorrow=await challenge(player);
  assert.equal(tomorrow.dateUtc,'2026-12-19');
  assert.equal(tomorrow.playedCount,0);
  assert.equal(tomorrow.completedSessionId,undefined);
  assert.equal((await request(player,'/sessions','POST',startBody)).data.code,'DAILY_EXPIRED');
  assert.equal((await get(player,'/sessions','POST',{...startBody,dailyChallengeId:tomorrow.challengeId})).dailyChallengeId,
    tomorrow.challengeId);
});

test('each manager can restart their own timed XI, and only the host can dissolve the room',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fca32-room-restart-'));
  let now=Date.now();
  const server=createApp({statePath:join(dir,'game.sqlite'),clock:()=>now,recapOptions:{mongoUri:'',redisUrl:''}});
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const host=token(), guest=token();
  const room=await get(host,'/friends/rooms','POST',{
    competition:'worldcup',roomName:'Restartable room',pickSeconds:20,difficulty:'from_memory',
  });
  const path='/friends/rooms/'+room.roomCode;
  const joined=await get(guest,path+'/join','POST',{});
  const hostPath='/sessions/'+room.sessionId, guestPath='/sessions/'+joined.sessionId;
  const setup={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
  await get(host,path+'/ready','POST',{...setup,teamName:'Home XI'});
  await get(guest,path+'/ready','POST',{...setup,teamName:'Away XI'});
  await get(host,path+'/start-draft','POST');
  assert.equal((await request(host,path+'/restart-draft','POST')).status,409);
  assert.equal((await request(guest,path+'/dissolve','POST')).status,403);
  for(let pick=0;pick<22;pick++) {
    now+=20_001;
    const turn=await get(host,path);
    assert.equal(turn.lastPick.isAuto,true);
  }
  const homeBefore=await get(host,hostPath);
  const awayBefore=await get(guest,guestPath);
  assert.equal(awayBefore.telemetry.filledCount,11);
  const restarted=await get(guest,path+'/restart-draft','POST');
  assert.equal(restarted.room.turnSessionId,joined.sessionId);
  assert.equal(restarted.room.turnDeadline-now,20_000);
  assert.equal(restarted.room.lastPick,undefined);
  assert.deepEqual(await get(host,hostPath),homeBefore);
  assert.equal((await get(host,path)).members.find(member=>member.memberId===joined.sessionId).filledCount,0);
  assert.equal(restarted.draft.difficulty,'from_memory');
  assert.equal(restarted.draft.currentDraw,null);
  assert.equal(restarted.draft.telemetry.filledCount,0);
  assert.ok(restarted.draft.seedNumber>awayBefore.seedNumber && restarted.draft.draftRevision>awayBefore.draftRevision);
  assert.equal(restarted.draft.teamName,awayBefore.teamName);
  assert.equal((await request(guest,guestPath+'/picks','POST',{
    cardId:'unfinished',slotIndex:0,revision:restarted.draft.draftRevision,
  })).status,400);
  for(let pick=0;pick<11;pick++) {
    assert.equal((await get(host,path)).turnSessionId,joined.sessionId);
    now+=20_001;
    await get(host,path);
  }
  assert.deepEqual(await get(host,hostPath),homeBefore);
  assert.equal((await get(host,path)).status,'draft_complete');

  const hostRestart=await get(host,path+'/restart-draft','POST');
  assert.equal(hostRestart.room.turnSessionId,room.sessionId);
  const guestRestart=await get(guest,path+'/restart-draft','POST');
  assert.equal(guestRestart.room.turnSessionId,room.sessionId);
  assert.equal(guestRestart.room.turnDeadline,hostRestart.room.turnDeadline);
  assert.equal((await request(guest,path+'/dissolve','POST')).status,403);
  await get(host,path+'/dissolve','POST');
  for(const [owner,draftPath] of [[host,hostPath],[guest,guestPath]]) {
    assert.equal((await request(owner,draftPath)).status,404);
    assert.equal((await request(owner,path)).status,404);
  }
  assert.equal((await request(guest,path+'/join','POST',{})).status,404);

  const nextRoom=await create(host,'R16');
  const nextPath='/friends/rooms/'+nextRoom.roomCode;
  await enter(guest,nextRoom.roomCode);
  await get(host,nextPath+'/leave','POST');
  const next=await get(guest,nextPath);
  assert.equal(next.host,true);
  await get(guest,nextPath+'/dissolve','POST');
  assert.equal((await request(host,nextPath+'/preview')).status,404);
});

test('untimed standard rooms keep their turns and never auto-pick',async t=>{
  let now=Date.now();
  const server=createApp({statePath:':memory:',clock:()=>now,recapOptions:{mongoUri:'',redisUrl:''}});
  t.after(async()=>{ await new Promise(resolve=>server.close(resolve)); });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const host=token(),guest=token();
  const room=await get(host,'/friends/rooms','POST',{
    competition:'worldcup',roomName:'Unhurried final',start:'FINAL',pickSeconds:0,difficulty:'from_memory',
  });
  const path='/friends/rooms/'+room.roomCode;
  const joined=await get(guest,path+'/join','POST',{});
  const players=[{owner:host,id:room.sessionId},{owner:guest,id:joined.sessionId}];
  const lineupPath=id=>path+'/members/'+id+'/lineup';
  const empty=await get(guest,lineupPath(room.sessionId));
  assert.equal(empty.slots.length,11);
  assert.ok(empty.slots.every(slot=>slot.card===null));
  assert.equal((await fetch(origin+'/api/v1'+lineupPath(room.sessionId))).status,401);
  assert.equal((await request(token(),lineupPath(room.sessionId))).status,404);
  assert.equal((await request(guest,'/sessions/'+room.sessionId)).status,404);
  assert.equal((await request(host,lineupPath('00000000-0000-0000-0000-000000000000'))).status,404);
  const setup={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
  assert.equal(joined.pickSeconds,0);
  assert.equal((await request(host,path+'/start-draft','POST')).status,409);
  await get(host,path+'/ready','POST',{...setup,teamName:'Untimed Home'});
  await get(guest,path+'/ready','POST',{...setup,teamName:'Untimed Away',formation:'4-4-2'});
  assert.equal((await get(host,lineupPath(joined.sessionId))).formation,'4-4-2');
  const started=await get(host,path+'/start-draft','POST');
  assert.equal(started.turnSessionId,room.sessionId);
  assert.equal(started.turnDeadline,undefined);
  assert.equal((await request(guest,'/sessions/'+joined.sessionId+'/roll','POST',{
    rerollKind:'initial',revision:1,
  })).data.code,'NOT_YOUR_TURN');
  for(let index=0;index<22;index++) {
    const {owner,id}=players[index%2];
    const draftPath='/sessions/'+id;
    const draw=await rollTurn(owner,draftPath);
    const eligibility=draw.currentDraw.eligibleSlotIndicesByCard;
    const card=draw.currentDraw.cards.find(item=>eligibility[item.card_id]?.length);
    now+=5*60_000;
    const waiting=await get(owner,path);
    assert.equal(waiting.turnSessionId,id);
    assert.equal(waiting.turnDeadline,undefined);
    assert.equal(waiting.lastPick?.isAuto??false,false);
    await get(owner,draftPath+'/picks','POST',{cardId:card.card_id,slotIndex:eligibility[card.card_id][0],revision:draw.draftRevision});
    if(index===0) {
      const partial=await get(guest,lineupPath(id));
      assert.equal(partial.slots.filter(slot=>slot.card).length,1);
      assert.ok(partial.slots.some(slot=>slot.card?.card_id===card.card_id));
      assert.deepEqual(Object.keys(partial).sort(),['activeEdges','competition','formation','ratingsHidden','slots']);
      assert.equal(partial.ratingsHidden,true);
      assert.ok(partial.slots.every(slot=>!slot.card||(!Object.hasOwn(slot.card,'ovr')&&!Object.hasOwn(slot.card,'legend'))));
    }
  }
  const complete=await get(host,path);
  assert.equal(complete.status,'draft_complete');
  assert.deepEqual(complete.members.map(member=>member.filledCount),[11,11]);
  const hostPath='/sessions/'+room.sessionId;
  const hostBeforeSwap=await get(host,hostPath);
  const [first,second]=hostBeforeSwap.slots.filter(slot=>slot.role==='CB');
  const home=await get(host,hostPath+'/slots/swap','POST',{
    fromSlotIndex:first.slotIndex,toSlotIndex:second.slotIndex,revision:hostBeforeSwap.draftRevision,
  });
  const swapped=await get(guest,lineupPath(room.sessionId));
  assert.equal(swapped.slots[first.slotIndex].card.card_id,second.card.card_id);
  assert.deepEqual(swapped.activeEdges,home.telemetry.activeEdges);
  const rosterAfterSwap=await get(guest,path);
  assert.equal(rosterAfterSwap.members.find(member=>member.memberId===room.sessionId).draftRevision,home.draftRevision);
  const restart=await get(guest,path+'/restart-draft','POST');
  assert.equal(restart.room.turnSessionId,joined.sessionId);
  assert.equal(restart.room.turnDeadline,undefined);
  assert.equal(restart.draft.difficulty,'from_memory');
  assert.ok((await get(host,lineupPath(joined.sessionId))).slots.every(slot=>slot.card===null));
  await draft(guest,joined.sessionId);
  assert.deepEqual(await get(host,hostPath),home);
  await get(host,hostPath+'/simulate/start','POST',{revision:home.draftRevision});
  assert.equal((await get(guest,path)).status,'simulating');
  const revealed=await get(guest,lineupPath(room.sessionId));
  assert.equal(revealed.ratingsHidden,false);
  assert.ok(revealed.slots.every(slot=>slot.card.ovr>0));
  await get(guest,path+'/leave','POST');
  assert.equal((await request(host,lineupPath(joined.sessionId))).status,404);
  assert.equal((await request(guest,lineupPath(room.sessionId))).status,404);
});

test('timed Free Mode starts after shortlisting and auto-picks from each manager’s squads',async t=>{
  let now=Date.now();
  const server=createApp({statePath:':memory:',clock:()=>now,recapOptions:{mongoUri:'',redisUrl:''}});
  t.after(async()=>{ await new Promise(resolve=>server.close(resolve)); });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const host=token(),guest=token(),departing=token();
  const room=await get(host,'/friends/rooms','POST',{
    competition:'worldcup',roomName:'Timed shortlist',mode:'free',pickSeconds:30,
  });
  const path='/friends/rooms/'+room.roomCode;
  const joined=await get(guest,path+'/join','POST',{});
  await get(departing,path+'/join','POST',{});
  const setup={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
  for(const [owner,teamName] of [[host,'Timed Home'],[guest,'Timed Away'],[departing,'Timed Departing']])
    await get(owner,path+'/ready','POST',{...setup,teamName});
  const opened=await get(host,path+'/start-draft','POST');
  assert.equal(opened.turnDeadline,undefined);
  const brazil=(await get(host,'/archive/squads?competition=worldcup&search=Brazil&editionYear=2002')).items[0];
  const france=(await get(guest,'/archive/squads?competition=worldcup&search=France&editionYear=1998')).items[0];
  const hostDraft=await get(host,path+'/squads','POST',{freeSquadIds:[brazil.squad_id],revision:1});
  await get(guest,path+'/squads','POST',{freeSquadIds:[france.squad_id],revision:1});
  now+=120_000;
  const waiting=await get(host,path);
  assert.equal(waiting.turnSessionId,undefined);
  assert.equal(waiting.turnDeadline,undefined);
  assert.deepEqual(waiting.members.map(member=>member.filledCount),[0,0,0]);
  const hostPath='/sessions/'+room.sessionId;
  const firstRoll={rerollKind:'initial',manualSquadId:brazil.squad_id,revision:hostDraft.draft.draftRevision};
  assert.equal((await request(host,hostPath+'/roll','POST',firstRoll)).data.code,'NOT_YOUR_TURN');
  await get(departing,path+'/leave','POST');
  const started=await get(guest,path);
  assert.equal(started.turnSessionId,room.sessionId);
  assert.equal(started.turnDeadline-now,30_000);
  const draw=await get(host,hostPath+'/roll','POST',firstRoll);
  assert.equal(draw.currentDraw.squad.squad_id,brazil.squad_id);
  for(let index=0;index<22;index++) {
    now+=30_001;
    const current=await get(guest,path);
    assert.equal(current.lastPick.isAuto,true);
    assert.equal(current.lastPick.sessionId,index%2?joined.sessionId:room.sessionId);
  }
  assert.equal((await get(host,path)).status,'draft_complete');
  for(const [owner,id,squad] of [[host,room.sessionId,brazil],[guest,joined.sessionId,france]]) {
    const completed=await get(owner,'/sessions/'+id);
    assert.equal(completed.telemetry.filledCount,11);
    assert.ok(completed.slots.every(slot=>slot.card.squad_id===squad.squad_id));
    const visible=await get(owner===host?guest:host,path+'/members/'+id+'/lineup');
    assert.equal(visible.ratingsHidden,false);
    assert.deepEqual(visible.slots.map(slot=>slot.card.ovr),completed.slots.map(slot=>slot.card.ovr));
  }
  const restarted=await get(guest,path+'/restart-draft','POST');
  assert.equal(restarted.room.turnSessionId,joined.sessionId);
  assert.equal(restarted.room.turnDeadline-now,30_000);
  assert.deepEqual(restarted.draft.freeSquads.map(squad=>squad.squad_id),[france.squad_id]);
  assert.deepEqual(restarted.room.members.map(member=>member.filledCount),[11,0]);
});

test('Free Mode friends shortlist independently after readiness and solo reset removes only its own draft',async t=>{
  const server=createApp({statePath:':memory:',recapOptions:{mongoUri:'',redisUrl:''}});
  t.after(async()=>{ await new Promise(resolve=>server.close(resolve)); });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const host=token(),guest=token();
  const room=await get(host,'/friends/rooms','POST',{
    competition:'worldcup',roomName:'Free Mode with friends',mode:'free',difficulty:'from_memory',start:'R16',draftRange:{from:1998,to:2002},
    aiOpponentRange:{from:2022,to:2022},
  });
  assert.equal(room.mode,'free');
  assert.equal(room.pickSeconds,undefined);
  const roomPath='/friends/rooms/'+room.roomCode;
  assert.equal((await get(guest,roomPath+'/preview')).mode,'free');
  const joined=await get(guest,roomPath+'/join','POST',{});
  assert.deepEqual(joined.aiOpponentRange,{from:2022,to:2022});
  const hostPath='/sessions/'+room.sessionId,guestPath='/sessions/'+joined.sessionId;
  const setup={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
  const hostReady=await get(host,roomPath+'/ready','POST',{...setup,teamName:'Free Home'});
  assert.equal((await request(host,roomPath+'/start-draft','POST')).status,409);
  const guestReady=await get(guest,roomPath+'/ready','POST',{...setup,teamName:'Free Away'});
  assert.equal((await request(guest,roomPath+'/start-draft','POST')).status,403);
  assert.equal((await request(guest,roomPath+'/squads','POST',{freeSquadIds:['invalid'],revision:1})).status,409);
  await get(host,roomPath+'/start-draft','POST');
  const started=await get(guest,roomPath);
  assert.equal(started.status,'drafting');
  assert.equal(started.turnDeadline,undefined);
  assert.equal(started.members.every(member=>!member.squadsSelected),true);
  assert.equal((await request(guest,guestPath+'/roll','POST',{rerollKind:'initial',revision:guestReady.draft.draftRevision})).status,409);
  const options=await get(host,'/archive/squads?competition=worldcup&search=Brazil&editionYear=2002');
  const brazil=options.items[0].squad_id;
  const options2=await get(guest,'/archive/squads?competition=worldcup&search=France&editionYear=1998');
  const france=options2.items[0].squad_id;
  const pool=await get(guest,'/archive/squads?competition=worldcup&fromEditionYear=1998&toEditionYear=2002&pageSize=100');
  assert.deepEqual(pool.availableEditions.map(e=>e.edition_year),[2002,1998]);
  assert.ok(pool.items.every(item=>[1998,2002].includes(item.edition_year)));
  const guestSquads=[france,brazil,...pool.items.map(s=>s.squad_id).filter(id=>id!==france&&id!==brazil)];
  assert.ok(guestSquads.length>=31);
  const outside=(await get(host,'/archive/squads?competition=worldcup&editionYear=2010')).items[0].squad_id;
  const team=owner=>owner===host?hostReady.draft:guestReady.draft;
  const shortlist=(owner,ids)=>request(owner,roomPath+'/squads','POST',{freeSquadIds:ids,revision:team(owner).draftRevision});
  assert.equal((await shortlist(host,[])).status,400);
  assert.deepEqual(joined.draftRange,{from:1998,to:2002});
  assert.equal((await shortlist(guest,guestSquads.slice(0,31))).status,400);
  assert.equal((await shortlist(guest,[outside])).status,400);
  assert.equal((await shortlist(host,[brazil,brazil])).status,400);
  assert.equal((await shortlist(host,['ucl/invalid'])).status,400);
  assert.equal((await shortlist(host,[brazil])).status,200);
  assert.equal((await request(host,hostPath+'/simulate/start','POST',{revision:2})).status,409);
  const completedHome=await draft(host,room.sessionId);
  assert.equal(completedHome.difficulty,'from_memory');
  assert.equal(completedHome.telemetry.overallRating,null);
  assert.equal(completedHome.featuredSquad.squad_id,brazil);
  assert.equal((await get(guest,guestPath)).telemetry.filledCount,0);
  const beforePractice=await get(guest,roomPath);
  assert.deepEqual(beforePractice.members.map(member=>[member.squadsSelected,member.filledCount]),[[true,11],[false,0]]);
  const revision=completedHome.draftRevision;
  assert.equal((await request(guest,hostPath+'/practice')).status,404);
  const practice=await get(host,hostPath+'/practice','POST',{action:'kickoff',revision,style:'balanced',playstyle:'direct_long_ball'});
  assert.equal(practice.opponent.edition,'2022');
  assert.equal(practice.match.stageId,'FRIENDLY');
  assert.equal(practice.match.metrics.home.playstyle,'direct_long_ball');
  assert.equal((await request(host,hostPath+'/practice','POST',{action:'resume',revision,style:'defensive'})).data.code,
    'TACTICS_LOCKED');
  const fullPractice=await get(host,hostPath+'/practice','POST',{action:'resume',revision});
  assert.equal(fullPractice.match.duration,90);
  assert.equal(fullPractice.match.metrics.home.playstyle,'direct_long_ball');
  assert.deepEqual(fullPractice.match.events.filter(event=>event.minute<=45),practice.match.events);
  assert.equal((await get(host,hostPath+'/practice','POST',{action:'reset',revision})).phase,'scouting');
  assert.deepEqual(await get(host,hostPath),completedHome);
  assert.deepEqual({...await get(guest,roomPath),serverTime:beforePractice.serverTime},beforePractice);
  const roomShortlist=guestSquads.slice(0,30);
  assert.equal((await shortlist(guest,roomShortlist)).status,200);
  const guestPending=await get(guest,guestPath);
  assert.equal((await request(guest,guestPath+'/roll','POST',{
    rerollKind:'initial',manualSquadId:outside,revision:guestPending.draftRevision,
  })).status,400);
  const randomGuest=await get(guest,guestPath+'/roll','POST',{
    rerollKind:'initial',randomShortlistedSquad:true,includePreview:true,revision:guestPending.draftRevision,
  });
  assert.ok(roomShortlist.includes(randomGuest.currentDraw.squad.squad_id));
  assert.ok(randomGuest.currentDraw.previewSquads.every(squad=>roomShortlist.includes(squad.squad_id)));
  await get(guest,guestPath+'/roll','POST',{
    rerollKind:'initial',manualSquadId:france,revision:randomGuest.draftRevision,
  });
  const completedAway=await draft(guest,joined.sessionId);
  assert.equal(completedAway.featuredSquad.squad_id,randomGuest.currentDraw.squad.squad_id);
  assert.equal((await get(host,roomPath)).status,'draft_complete');
  const fresh=await get(guest,roomPath+'/restart-draft','POST');
  assert.deepEqual(fresh.draft.freeSquads.map(squad=>squad.squad_id),roomShortlist);
  assert.deepEqual(fresh.draft.draftRange,{from:1998,to:2002});
  assert.deepEqual(fresh.draft.aiOpponentRange,{from:2022,to:2022});
  assert.equal(fresh.draft.difficulty,'from_memory');
  assert.equal(fresh.room.status,'drafting');
  assert.equal(fresh.draft.telemetry.filledCount,0);
  assert.deepEqual(await get(host,hostPath),completedHome);
  assert.equal((await request(guest,guestPath+'/reset','POST')).status,409);
  const guestXI=await draft(guest,joined.sessionId);
  const guestKickoff=await request(guest,guestPath+'/simulate/start','POST',{revision:guestXI.draftRevision});
  assert.equal(guestKickoff.status,403);
  assert.equal(guestKickoff.data.code,'HOST_ONLY');
  const kickoff=await get(host,hostPath+'/simulate/start','POST',{revision:completedHome.draftRevision});
  assert.ok(kickoff.roundMatches.every(match=>[match.homeEdition,match.awayEdition].every(edition=>['Draft XI','2022'].includes(edition))));
  assert.equal((await get(guest,guestPath+'/simulate/state')).revision,kickoff.revision);
  assert.equal((await request(host,hostPath+'/practice')).status,409);

  const free={mode:'free',competition:'worldcup',draftRange:{from:1998,to:2002},deferFirstDraw:true};
  assert.equal((await request(host,'/sessions','POST',{...free,freeSquadIds:guestSquads.slice(0,31)})).status,400);
  assert.equal((await request(host,'/sessions','POST',{...free,freeSquadIds:[outside]})).status,400);
  assert.equal((await get(host,'/sessions','POST',{...free,freeSquadIds:roomShortlist})).freeSquads.length,30);
  assert.equal((await request(host,'/sessions','POST',{...free,mode:'standard',draftRange:{from:2002,to:1998}})).status,400);
  assert.equal((await request(host,'/sessions','POST',{...free,mode:'daily'})).status,400);
  assert.equal((await request(host,'/sessions','POST',{competition:'worldcup',aiOpponentRange:{from:2022,to:1998}})).status,400);
  assert.equal((await request(host,'/sessions','POST',{competition:'worldcup',aiOpponentRange:{from:2019,to:2022}})).status,400);
  const dailyRange=await get(host,'/sessions','POST',{competition:'worldcup',mode:'daily',aiOpponentRange:{from:2026,to:2026},aiTacticsSource:'historical'});
  assert.deepEqual(dailyRange.aiOpponentRange,{from:2026,to:2026});
  assert.equal(dailyRange.aiTacticsSource,'historical');
  assert.equal(dailyRange.editableTactics,false);
  assert.equal(dailyRange.draftRange,undefined);
  const dailySetup=await get(host,'/sessions/'+dailyRange.sessionId+'/setup','PATCH',{formation:'4-6-0',
    style:'attacking',playstyle:'false_nine_build_up',lockSetup:true,revision:dailyRange.draftRevision});
  assert.equal(dailySetup.formation,'4-6-0');
  assert.equal(dailySetup.aiTacticsSource,'historical');
  assert.equal(dailySetup.playstyle,'false_nine_build_up');
  assert.equal(dailySetup.slots.filter(slot=>slot.line==='FW').length,0);
  assert.equal((await request(host,'/sessions','POST',{mode:'standard',competition:'ucl',leagueId:'la-liga',
    leagueEditionYear:2026,draftRange:{from:2002,to:2026}})).status,400);
  const missingTactics=await request(host,'/sessions','POST',{competition:'ucl',leagueId:'bundesliga',
    leagueEditionYear:2027,aiTacticsSource:'historical'});
  assert.equal(missingTactics.status,422);
  assert.equal(missingTactics.data.code,'HISTORICAL_TACTICS_UNAVAILABLE');
  assert.match(missingTactics.data.message,/SV Elversberg/);
  assert.equal((await request(host,'/sessions','POST',{competition:'ucl',aiTacticsSource:'historical',aiLegTactics:'editable'})).status,400);
  assert.equal((await request(host,'/sessions','POST',{competition:'ucl',aiTacticsSource:'arbitrary'})).status,400);
  assert.equal((await request(host,'/sessions','POST',{competition:'ucl',aiTacticsSource:'historical',
    aiOpponentRange:{from:1956,to:1956}})).data.code,'HISTORICAL_TACTICS_UNAVAILABLE');
  const present=await get(host,'/sessions','POST',{mode:'standard',competition:'ucl',
    draftRange:{from:2027,to:2027},editableTactics:true,aiLegTactics:'editable'});
  assert.equal(present.aiLegTactics,'editable');
  assert.equal((await rollTurn(host,'/sessions/'+present.sessionId)).currentDraw.squad.edition_year,2027);
  const solo=await get(host,'/sessions','POST',{mode:'standard',competition:'worldcup',draftRange:{from:2026,to:2026}});
  const soloPath='/sessions/'+solo.sessionId;
  const rolled=await rollTurn(host,soloPath);
  assert.equal(rolled.currentDraw.squad.edition_year,2026);
  assert.equal((await request(host,soloPath+'/roll','POST',{rerollKind:'another_edition',revision:rolled.draftRevision})).status,409);
  const rerolled=await get(host,soloPath+'/roll','POST',{rerollKind:'another_team',revision:rolled.draftRevision});
  assert.equal(rerolled.currentDraw.squad.edition_year,2026);
  assert.notEqual(rerolled.currentDraw.squad.team_id,rolled.currentDraw.squad.team_id);
  const card=rerolled.currentDraw.cards.find(item=>rerolled.currentDraw.eligibleSlotIndicesByCard[item.card_id]?.length);
  await get(host,soloPath+'/picks','POST',{cardId:card.card_id,slotIndex:rerolled.currentDraw.eligibleSlotIndicesByCard[card.card_id][0],
    revision:rerolled.draftRevision});
  assert.equal((await request(guest,soloPath+'/reset','POST')).status,404);
  assert.deepEqual(await get(host,soloPath+'/reset','POST'),{reset:true});
  assert.equal((await request(host,soloPath)).status,404);
  assert.equal((await get(host,roomPath)).status,'simulating');
});

test('shared rooms, permissions, archive, replay identity, concurrency and persistence',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fca-state-test-'));
  let draftClock=Date.now();
  const dist=join(dir,'dist');
  mkdirSync(dist);
  writeFileSync(join(dist,'index.html'),'<h1>Test frontend</h1>');
  writeFileSync(join(dist,'assets.json'),'{"public":true}');
  writeFileSync(join(dir,'private.json'),'{"public":false}');
  symlinkSync(join(dir,'private.json'),join(dist,'outside.json'));
  const opts={statePath:join(dir,'game.sqlite'),dist,trustedProxies:[],origins:['https://game.example'],clock:()=>draftClock,
    recapOptions:{mongoUri:'',redisUrl:''}};
  let server=createApp(opts);
  async function start() {
    server.listen(0,'127.0.0.1');await once(server,'listening');
    origin='http://127.0.0.1:'+server.address().port;
  }
  async function stop() { if(server.listening) {server.close();await once(server,'close');} }
  t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
  await start();
  const web=await fetch(origin);
  assert.equal(web.status,200);
  assert.match(web.headers.get('content-security-policy'),/script-src 'self'/);
  assert.match(web.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(web.headers.get('x-content-type-options'),'nosniff');
  assert.equal(await web.text(),'<h1>Test frontend</h1>');
  assert.equal((await fetch(origin+'/outside.json')).status,404);
  const staticAsset=await fetch(origin+'/assets.json');
  assert.deepEqual(await staticAsset.json(),{public:true});
  if(process.platform!=='win32') assert.equal(statSync(opts.statePath).mode&0o777,0o600);
  const boot=await get(human1,'/bootstrap');
  assert.deepEqual(boot.recentCups,[]);
  assert.ok(boot.competitions.find(x=>x.competition==='ucl').cardsCount>=73204,
    'UCL catalog contains at least the original 73,204 cards');
  const archive=await get(human1,'/archive/squads?competition=worldcup&search=Brazil&pageSize=2');
  assert.equal(archive.items.length,2);
  const archivePage2=await get(human1,'/archive/squads?competition=worldcup&search=Brazil&pageSize=2&page=2');
  assert.equal(archivePage2.total,archive.total);
  assert.equal(new Set([...archive.items,...archivePage2.items].map(s=>s.squad_id)).size,4);
  const combinedSearch=await get(human1,'/archive/squads?competition=worldcup&search=France%201998');
  assert.deepEqual(combinedSearch.items.map(s=>s.squad_id),['worldcup/1998/wc:T-30']);
  const lastPage=Math.ceil(archive.total/2);
  assert.equal((await get(human1,`/archive/squads?competition=worldcup&search=Brazil&pageSize=2&page=${lastPage}`)).items.length,
    archive.total-2*(lastPage-1));
  assert.deepEqual((await get(human1,`/archive/squads?competition=worldcup&search=Brazil&pageSize=2&page=${lastPage+1}`)).items,[]);
  const filtered=await get(human1,'/archive/squads?competition=ucl&stage=qualifying&editionYear=2024&pageSize=3');
  assert.equal(filtered.items.length,3);
  assert.ok(filtered.items.every(s=>s.stage_reached==='qualifying'&&s.edition_year===2024));
  for(const bad of ['page=0','page=1e1','pageSize=301','editionYear=','stage=unknown'])
    assert.equal((await request(human1,'/archive/squads?competition=ucl&'+bad)).status,400);
  assert.equal((await request(human1,'/bootstrap','GET',undefined,{Origin:'https://untrusted.example'})).status,403);
  assert.equal((await request(human1,'/bootstrap','GET',undefined,{Origin:'https://game.example'})).headers.get('access-control-allow-origin'),'https://game.example');
  assert.equal((await request(human1,'/health','DELETE')).status,405);
  const unsupported=await fetch(origin+'/api/v1/sessions',{
    method:'POST',headers:{Authorization:'Bearer '+human1,'Content-Type':'text/plain'},body:'invalid format',
  });
  assert.equal(unsupported.status,415);
  await unsupported.text();
  assert.equal((await request(human1,'/sessions','POST',{teamName:'x'.repeat(17_000)})).status,413);
  const streamed=await fetch(origin+'/api/v1/sessions',{method:'POST',duplex:'half',headers:{
    Authorization:'Bearer '+human1,'Content-Type':'application/json',
  },body:new ReadableStream({start(controller) {
    controller.enqueue(new TextEncoder().encode(JSON.stringify({teamName:'x'.repeat(17_000)})));
    controller.close();
  }})});
  assert.equal(streamed.status,413);
  await streamed.text();
  const detail=await get(human1,'/archive/squads/'+encodeURIComponent(archive.items[0].squad_id));
  assert.equal(detail.cards.length,archive.items[0].draft_cards);
  const room=await get(human1,'/friends/rooms','POST',{
    roomName:'Memory final', competition:'ucl', start:'FINAL', pickSeconds:20,
    password:'league pass', difficulty:'from_memory',
  });
  assert.equal(room.capacity,2);
  assert.equal(room.difficulty,'from_memory');
  assert.equal((await request(anonymous,`/friends/rooms/${room.roomCode}`)).status,404);
  assert.equal((await request(human2,`/friends/rooms/${room.roomCode}/join`,'POST',{})).data.code,'ROOM_PASSWORD');
  assert.equal((await request(human2,`/friends/rooms/${room.roomCode}/join`,'POST',{teamName:'Visitors',password:'wrong'})).status,403);
  const publicPath='/friends/rooms/'+room.roomCode;
  assert.deepEqual(await get(human2,publicPath+'/preview'),{requiresPassword:true});
  const guest=await enter(human2,room.roomCode);
  assert.equal(guest.members.length,2);
  assert.equal((await get(human2,`/friends/rooms/${room.roomCode}/join`,'POST',{})).sessionId,guest.sessionId);
  assert.equal((await request(token(),`/friends/rooms/${room.roomCode}/join`,'POST',{teamName:'Extra',password:'league pass'})).status,409);
  assert.equal((await request(anonymous,`/sessions/${guest.sessionId}`)).status,404);
  const hostDraft='/sessions/'+room.sessionId, guestDraft='/sessions/'+guest.sessionId;
  const readyPath=publicPath+'/ready';
  const homeSetup={ready:true,teamName:'Home XI',style:'ultra_attacking',playstyle:'high_line',formation:'3-4-2-1',revision:0};
  const awaySetup={ready:true,teamName:'Visitors',style:'ultra_defensive',playstyle:'ultra_low_block',formation:'5-4-1',revision:0};
  assert.equal((await request(human1,hostDraft+'/roll','POST',{rerollKind:'initial',revision:0})).data.code,'NOT_YOUR_TURN');
  assert.equal((await request(human1,hostDraft+'/setup','PATCH',{...homeSetup,revision:0})).data.code,'ROOM_LOCKED');
  assert.equal((await request(human1,readyPath,'POST',{...homeSetup,playstyle:'low_block'})).status,400);
  assert.equal((await request(human1,publicPath+'/start-draft','POST')).status,409);
  assert.equal((await request(human1,hostDraft+'/simulate/start','POST',{revision:0})).data.code,'SESSION_INCOMPLETE');
  const ready=await get(human1,readyPath,'POST',homeSetup);
  assert.equal(ready.room.status,'lobby');
  assert.equal(ready.draft.teamName,'Home XI');
  assert.equal(ready.draft.difficulty,'from_memory');
  assert.equal(ready.draft.seed,'Seed #'+ready.draft.seedNumber);
  assert.equal((await request(human2,readyPath,'POST',{...awaySetup,teamName:' home XI '})).data.code,'TEAM_NAME_TAKEN');
  const guestReady=await get(human2,readyPath,'POST',{...awaySetup,difficulty:'classic'});
  assert.equal(guestReady.room.status,'lobby');
  assert.ok(guestReady.room.members.every(member=>member.ready));
  assert.equal(guestReady.room.turnDeadline,undefined);
  assert.equal((await get(human1,publicPath)).status,'lobby');
  assert.equal((await request(human2,publicPath+'/start-draft','POST')).status,403);
  const openDraftRoom=await get(human1,publicPath+'/start-draft','POST');
  const openDraft={room:openDraftRoom,draft:guestReady.draft};
  assert.equal(openDraft.room.status,'drafting');
  assert.equal(openDraft.room.turnSessionId,room.sessionId);
  assert.equal(openDraft.room.turnDeadline,draftClock+20_000);
  assert.equal(openDraft.draft.difficulty,'from_memory');
  assert.equal((await request(human1,readyPath,'POST',{ready:false})).data.code,'ROOM_LOCKED');
  assert.equal((await request(human2,guestDraft+'/roll','POST',{rerollKind:'initial',revision:1})).data.code,'NOT_YOUR_TURN');
  const roll=await rollTurn(human1,hostDraft);
  assert.ok(roll.currentDraw.cards.every(card=>card.ovr===0&&card.pace===0&&card.tier===undefined&&card.archive_ovr===undefined));
  assert.deepEqual(roll.currentDraw.cards.map(card=>card.player_name),
    roll.currentDraw.cards.map(card=>card.player_name).sort((a,b)=>a.localeCompare(b)));
  const rerolls=await Promise.all(Array.from({length:2},()=>request(human1,hostDraft+'/roll','POST',{
    rerollKind:'another_team',revision:roll.draftRevision,
  })));
  assert.deepEqual(rerolls.map(x=>x.status).sort(),[200,409]);
  assert.equal(rerolls.find(x=>x.status===409).data.code,'STALE_DRAFT');
  const {currentDraw: rerolled}=rerolls.find(x=>x.status===200).data;
  assert.equal(rerolled.rerollsRemaining,2);
  assert.notEqual(rerolled.squad.team_id,roll.currentDraw.squad.team_id);
  assert.notEqual(rerolled.squad.edition_year,roll.currentDraw.squad.edition_year);
  draftClock+=20_001;
  await wait(650);
  assert.equal((await get(human1,hostDraft)).telemetry.filledCount,1);
  const afterTimeout=await get(human2,publicPath);
  assert.equal(afterTimeout.lastPick.isAuto,true);
  assert.equal(afterTimeout.turnSessionId,guest.sessionId);
  // Restart mid-draft so assignment and the deadline are exercised independently of process memory.
  await stop();
  server=createApp(opts);await start();
  assert.equal((await get(human2,publicPath)).turnDeadline,afterTimeout.turnDeadline);
  for(let i=1;i<22;i++) {
    const [owner,path,id]=i%2?[human2,guestDraft,guest.sessionId]:[human1,hostDraft,room.sessionId];
    const current=await get(owner,publicPath);
    assert.equal(current.turnSessionId,id);
    const lineup=await rollTurn(owner,path);
    const card=lineup.currentDraw.cards.find(c=>lineup.currentDraw.eligibleSlotIndicesByCard[c.card_id]?.length);
    const eligible=lineup.currentDraw.eligibleSlotIndicesByCard[card.card_id];
    const incompatible=lineup.slots.find(s=>!s.card&&!card.positions.includes(s.role));
    if(incompatible&&i===1) assert.equal((await request(owner,path+'/picks','POST',{
      revision:lineup.draftRevision,cardId:card.card_id,slotIndex:incompatible.slotIndex,
    })).data.code,'SLOT_INCOMPATIBLE');
    const selected=await get(owner,path+'/picks','POST',{
      revision:lineup.draftRevision,cardId:card.card_id,slotIndex:eligible[0],
    });
    assert.ok(card.positions.includes(selected.slots[eligible[0]].role));
    assert.equal(selected.currentDraw,null);
  }
  assert.equal((await get(human1,publicPath)).status,'draft_complete');
  let homeXI=await get(human1,hostDraft);
  const awayXI=await get(human2,guestDraft);
  const defenders=homeXI.slots.filter(x=>x.role==='CB');
  const swap={fromSlotIndex:defenders[0].slotIndex,toSlotIndex:defenders[1].slotIndex,revision:homeXI.draftRevision};
  const swaps=await Promise.all(Array.from({length:2},()=>request(human1,hostDraft+'/slots/swap','POST',swap)));
  assert.deepEqual(swaps.map(x=>x.status).sort(),[200,409]);
  assert.equal(swaps.find(x=>x.status===409).data.code,'STALE_DRAFT');
  assert.equal((await request(human1,hostDraft+'/simulate/start','POST',{revision:homeXI.draftRevision})).data.code,'STALE_DRAFT');
  homeXI=await get(human1,hostDraft);
  assert.equal(homeXI.slots[swap.fromSlotIndex].card.card_id,defenders[1].card.card_id);
  assert.ok(homeXI.slots.every(slot=>slot.card.ovr===0));
  assert.equal(homeXI.telemetry.overallRating,null);
  assert.equal((await request(human2,guestDraft+'/simulate/start','POST',{revision:awayXI.draftRevision})).status,403);
  const starts=await Promise.all(Array.from({length:2},()=>get(human1,hostDraft+'/simulate/start','POST',{revision:homeXI.draftRevision})));
  const [started,duplicate]=starts;
  const final=started.roundMatches[0], hostSide=final.homeId===room.sessionId?'home':'away';
  assert.equal(final.metrics[hostSide].playstyle,'high_line');
  assert.equal(final[hostSide+'Tactics'].formation,'3-4-2-1');
  assert.equal(final.metrics[hostSide==='home'?'away':'home'].playstyle,'ultra_low_block');
  assert.equal(started.startedAt,duplicate.startedAt);
  assert.deepEqual(started.roundMatches,duplicate.roundMatches);
  assert.equal((await get(human1,hostDraft)).draftRevision,homeXI.draftRevision+1);
  assert.ok((await get(human1,hostDraft)).slots.every(slot=>slot.card.ovr>0));
  assert.equal((await request(human2,guestDraft+'/simulate/start','POST',{revision:awayXI.draftRevision})).status,403);
  for(const [route,method] of [['/setup','PATCH'],['/roll','POST'],['/picks','POST'],['/slots/swap','POST']])
    assert.equal((await request(human2,guestDraft+route,method,{revision:awayXI.draftRevision+1})).data.code,'INVALID_STATE');
  assert.equal((await request(token(),`/friends/rooms/${room.roomCode}/join`,'POST',{
    teamName:'Late join',password:'league pass',
  })).data.code,'INVALID_STATE');
  assert.equal((await get(human2,`/friends/rooms/${room.roomCode}`)).simulationRevision,started.revision);
  const reconnect=await request(human2,guestDraft+'/simulate/state','GET',undefined,{Connection:'close'});
  assert.equal(reconnect.status,200);
  const viewing=reconnect.data;
  assert.deepEqual(started.roundMatches,viewing.roundMatches);
  assert.equal(started.startedAt,viewing.startedAt);
  assert.equal(viewing.canControl,false);
  assert.equal(viewing.personalPlayback,true);
  assert.equal((await request(human1,hostDraft+'/simulate/speed','PATCH',{speed:'ultra',revision:started.revision})).status,404);
  assert.equal(viewing.playbackSpeed,undefined);
  assert.equal(viewing.playbackMs,undefined);
  const skipped=await get(human1,hostDraft+'/simulate/advance','POST',{action:'skip_match',revision:started.revision});
  assert.deepEqual(skipped.roundMatches,started.roundMatches);
  assert.equal(skipped.revision,started.revision+1);
  assert.deepEqual(skipped.skippedMatchIds,[final.matchId]);
  assert.equal((await get(human2,publicPath)).simulationRevision,viewing.revision);
  const waitingGuest=await get(human2,guestDraft+'/simulate/state');
  assert.deepEqual(waitingGuest.skippedMatchIds,[]);
  assert.equal(waitingGuest.revision,viewing.revision);
  assert.equal(waitingGuest.startedAt,viewing.startedAt);
  for (const action of ['skip_round','skip_to_end']) {
    assert.equal((await request(human1,hostDraft+'/simulate/advance','POST',{action,revision:skipped.revision})).status,409);
  }
  const clicks=await Promise.all(Array.from({length:2},()=>get(human1,hostDraft+'/simulate/advance','POST',{action:'next_match',revision:skipped.revision})));
  assert.equal(clicks[0].revision,skipped.revision+1);assert.equal(clicks[1].revision,skipped.revision+1);
  assert.equal(clicks[0].phase,'completed');
  assert.equal((await request(human2,guestDraft+'/sticker')).status,409);
  assert.equal((await get(human2,publicPath)).status,'simulating');
  const guestSkip=await get(human2,guestDraft+'/simulate/advance','POST',{action:'skip_match',revision:viewing.revision});
  assert.deepEqual(guestSkip.skippedMatchIds,[final.matchId]);
  assert.equal((await get(human2,guestDraft+'/simulate/advance','POST',{action:'next_match',revision:guestSkip.revision})).phase,'completed');
  const { recentCups }=await get(anonymous,'/bootstrap');
  assert.equal(recentCups.length,1);
  assert.deepEqual(Object.keys(recentCups[0]).sort(),
    ['id','competition','start','managers','matches','goals','completedAt'].sort());
  assert.notEqual(recentCups[0].id,room.roomCode);
  assert.deepEqual([recentCups[0].competition,recentCups[0].start,recentCups[0].managers,recentCups[0].matches,
    recentCups[0].goals],['ucl','FINAL',2,1,final.homeGoals+final.awayGoals]);
  const firstReplay=await get(human1,`/sessions/${room.sessionId}/simulate/replays`);
  assert.deepEqual(firstReplay.rounds[0].matches,started.roundMatches);
  draftClock+=120_001;
  assert.deepEqual(await get(human2,`/sessions/${guest.sessionId}/simulate/replays`),firstReplay);
  const album=await get(human1,'/album?competition=ucl');
  assert.equal(album.collectedCount,1);
  assert.equal(album.entries.find(item=>item.collected).stickerId,room.sessionId);
  const uncollected=album.entries.find(item=>!item.collected&&item.startingSquadId);
  assert.equal((await get(human1,'/archive/squads/'+encodeURIComponent(uncollected.startingSquadId))).squad.team_id,uncollected.teamId);
  const earned=await get(human1,hostDraft+'/sticker');
  const guestSticker=await get(human2,guestDraft+'/sticker');
  assert.deepEqual([earned.finishLabel,guestSticker.finishLabel].sort(),['Champions','Runner-up']);
  assert.equal((await request(human2,guestDraft+'/simulate/tactics','POST',{revision:0,style:'defensive',playstyle:'low_block'})).data.code,'TACTICS_LOCKED');
  const scorerId=card=>'ucl|'+card.player_id;
  const expected=earned.lineup.filter(line=>line.tournamentGoals>0).map(line=>({
    id:scorerId(line.card),playerName:line.card.player_name,goals:line.tournamentGoals,
    assists:line.tournamentAssists,campaigns:1,
  })).sort((a,b)=>b.goals-a.goals||b.assists-a.assists||a.playerName.localeCompare(b.playerName)||a.id.localeCompare(b.id));
  assert.deepEqual((await get(human1,'/scorers?competition=ucl')).items,expected);
  assert.deepEqual((await get(human1,'/scorers?competition=worldcup')).items,[]);
  assert.deepEqual((await get(anonymous,'/scorers?competition=all')).items,[]);
  assert.equal((await request(human1,'/scorers?competition=other')).status,400);
  await stop();
  server=createApp(opts);await start();
  assert.deepEqual((await get(human1,'/scorers?competition=ucl')).items,expected);
  assert.deepEqual(await get(human2,`/sessions/${guest.sessionId}/simulate/replays`),firstReplay);
  assert.deepEqual((await get(anonymous,'/bootstrap')).recentCups,recentCups);
  assert.equal((await get(human2,`/sessions/${guest.sessionId}/sticker`)).lineup.length,11);
  assert.equal((await request(human2,publicPath+'/dissolve','POST')).status,403);
  assert.deepEqual(await get(human1,publicPath+'/dissolve','POST'),{left:true});
  assert.equal((await request(human2,publicPath)).status,404);
  assert.equal((await request(human2,publicPath+'/join','POST',{password:'league pass'})).status,404);
  assert.equal((await get(human2,guestDraft)).friendRoomCode,undefined);
  assert.deepEqual(await get(human2,guestDraft+'/simulate/replays'),firstReplay);
  assert.deepEqual(await get(human1,hostDraft+'/sticker'),earned);
  const semi=await create(human1,'SF','worldcup');assert.equal(semi.capacity,4);
  const full=await create(human1,'full','worldcup');assert.equal(full.capacity,8);
  const remaining=await Promise.all(Array.from({length:9},(_,i)=>request(token(),`/friends/rooms/${full.roomCode}/join`,'POST',{
    teamName:'Manager '+i,password:'league pass',
  })));
  assert.equal(remaining.filter(r=>r.status===200).length,7);
  assert.deepEqual(remaining.filter(r=>r.status!==200).map(r=>r.data.code),['ROOM_FULL','ROOM_FULL']);
  assert.equal((await get(human1,`/friends/rooms/${full.roomCode}`)).members.length,8);
  const overflow=await request(token(),`/friends/rooms/${full.roomCode}/join`,'POST',{teamName:'Over cap',password:'league pass'});
  assert.equal(overflow.status,409);
  assert.equal(overflow.data.code,'ROOM_FULL');
  const open=await get(token(),'/friends/rooms','POST',{competition:'worldcup',roomName:'Open room'});
  assert.equal(open.pickSeconds,30);
  assert.equal(open.difficulty,'classic');
  assert.equal((await request(token(),'/friends/rooms','POST',{competition:'ucl',roomName:'Bad timer',pickSeconds:25})).status,400);
  assert.equal((await request(token(),'/friends/rooms','POST',{competition:'ucl',roomName:'Bad mode',difficulty:'expert'})).status,400);
  assert.deepEqual(await get(human2,'/friends/rooms/'+open.roomCode+'/preview'),{requiresPassword:false});
  assert.equal((await get(human2,'/friends/rooms/'+open.roomCode+'/join','POST',{})).members.length,2);
  const solo=await get(human1,'/sessions','POST',{competition:'worldcup',mode:'standard',teamName:'Solo XI'});
  assert.equal(solo.difficulty,'classic');
  assert.ok(solo.seedNumber>awayXI.seedNumber);
  assert.equal(solo.seed,`Seed #${solo.seedNumber}`);
  assert.equal(solo.setupLocked,false);
  const tactics={teamName:'Solo Setup XI',formation:'4-4-2',style:'attacking',playstyle:'vertical_possession'};
  const lockedSolo=await get(human1,`/sessions/${solo.sessionId}/setup`,'PATCH',{
    ...tactics,lockSetup:true,revision:solo.draftRevision
  });
  assert.equal(lockedSolo.setupLocked,true);
  assert.equal(lockedSolo.currentDraw,null);
  const resumedSolo=await get(human1,`/sessions/${solo.sessionId}`);
  for(const [key,value] of Object.entries(tactics)) assert.equal(resumedSolo[key],value);
  assert.equal((await request(human1,`/sessions/${solo.sessionId}/setup`,'PATCH',{
    formation:'4-3-3',revision:resumedSolo.draftRevision
  })).data.code,'DRAFT_SETUP_LOCKED');
  const soloXI=await draft(human1,solo.sessionId);
  assert.equal(soloXI.setupLocked,true);
  const soloStart=await get(human1,`/sessions/${solo.sessionId}/simulate/start`,'POST',{revision:soloXI.draftRevision});
  assert.equal(soloStart.roundMatches.length,24);
  const soloControls=`/sessions/${solo.sessionId}/simulate/advance`;
  assert.equal((await request(human1,soloControls,'POST',{action:'skip_match',revision:1,matchId:'other-round'})).status,400);
  const aiMatch=soloStart.roundMatches.find(match=>match.matchId!==soloStart.playbackMatchId);
  const soloSkip=await get(human1,soloControls,'POST',{action:'skip_match',revision:1,matchId:aiMatch.matchId});
  assert.deepEqual(soloSkip.skippedMatchIds,[aiMatch.matchId]);
  assert.equal(soloSkip.startedAt,soloStart.startedAt);
  assert.deepEqual(soloSkip.roundMatches,soloStart.roundMatches);
  const groupEnd=await get(human1,soloControls,'POST',{action:'skip_round',revision:2});
  assert.equal(groupEnd.phase,'stage_transition');
  assert.equal(groupEnd.record.wins+groupEnd.record.draws+groupEnd.record.losses,3);
  assert.deepEqual(groupEnd.skippedMatchIds,[]);
  const r32=await get(human1,soloControls,'POST',{action:'continue_stage',revision:3});
  assert.equal(r32.roundMatches[0].stageId,'R32');
  const soloEnd=await get(human1,soloControls,'POST',{action:'skip_to_end',revision:4});
  assert.equal(soloEnd.phase,'completed');
  // A 45-second room shows human fixtures in both legs and can skip the two-legged round.
  const host=token();
  const peers=[token(),token()];
  const quarter=await get(host,'/friends/rooms','POST',{competition:'ucl',roomName:'Two legs',start:'QF',pickSeconds:45,
    editableTactics:true,aiLegTactics:'locked',aiTacticsSource:'historical',draftRange:{from:2004,to:2027}});
  const quarterPath='/friends/rooms/'+quarter.roomCode;
  const joins=await Promise.all(peers.map(owner=>get(owner,quarterPath+'/join','POST',{})));
  assert.ok(joins.every(room=>room.aiLegTactics==='locked'&&room.aiTacticsSource==='historical'&&
    room.draftRange.from===2004&&room.draftRange.to===2027));
  const owners=new Map([[quarter.sessionId,host],...joins.map((guest,i)=>[guest.sessionId,peers[i]])]);
  await get(host,quarterPath+'/ready','POST',homeSetup);
  for(const [i,owner] of peers.entries()) {
    await get(owner,quarterPath+'/ready','POST',{...awaySetup,teamName:'Visitors '+i});
  }
  const quarterTurns=await get(host,quarterPath+'/start-draft','POST');
  assert.equal(quarterTurns.turnDeadline,draftClock+45_000);
  const quarterDraft='/sessions/'+quarter.sessionId;
  let turn=quarterTurns;
  for(let i=0;i<33;i++) {
    const owner=owners.get(turn.turnSessionId);
    const path='/sessions/'+turn.turnSessionId;
    const lineup=await rollTurn(owner,path);
    const draw=lineup.currentDraw;
    assert.ok(draw.squad.edition_year>=2004&&draw.squad.edition_year<=2027);
    const card=draw.cards.find(c=>draw.eligibleSlotIndicesByCard[c.card_id]?.length);
    await get(owner,path+'/picks','POST',{
      revision:lineup.draftRevision,cardId:card.card_id,slotIndex:draw.eligibleSlotIndicesByCard[card.card_id][0],
    });
    turn=await get(host,quarterPath);
  }
  const quarterXI=await get(host,quarterDraft);
  const leg1=await get(host,quarterDraft+'/simulate/start','POST',{revision:quarterXI.draftRevision});
  assert.equal(leg1.roundMatches[0].aggregate.leg,1);
  const featured=leg1.roundMatches.filter(match=>owners.has(match.homeId)||owners.has(match.awayId));
  assert.ok(featured.length>=2&&featured.length<leg1.roundMatches.length);
  assert.equal(leg1.playbackCount,featured.length);
  const ownFirst=new Map();
  for(const [id,owner] of owners) {
    const viewer=await get(owner,'/sessions/'+id+'/simulate/state');
    const own=featured.find(match=>match.homeId===id||match.awayId===id);
    assert.equal(viewer.playbackMatchId,own.matchId);
    assert.equal(viewer.startedAt,leg1.startedAt);
    assert.deepEqual(viewer.roundMatches,leg1.roundMatches);
    ownFirst.set(id,[own,...featured.filter(match=>match!==own)].map(match=>match.matchId));
  }
  let shared=leg1;
  const quarterControls=quarterDraft+'/simulate/advance';
  for(const action of ['skip_match','skip_round','skip_to_end']) {
    assert.equal((await request(host,quarterControls,'POST',{action,revision:shared.revision})).status,409);
    assert.equal((await get(host,quarterDraft+'/simulate/state')).revision,shared.revision);
  }
  assert.equal((await request(peers[0],'/sessions/'+joins[0].sessionId+'/simulate/advance','POST',{
    action:'next_match',revision:shared.revision,
  })).status,403);
  for(let step=1;step<featured.length;step++) {
    shared=await get(host,quarterControls,'POST',{action:'next_match',revision:shared.revision});
    assert.equal(shared.playbackIndex,step);
    for(const [id,owner] of owners) {
      const viewer=await get(owner,'/sessions/'+id+'/simulate/state');
      assert.equal(viewer.playbackMatchId,ownFirst.get(id)[step]);
      assert.deepEqual(viewer.finishedPlaybackMatchIds,ownFirst.get(id).slice(0,step));
      assert.equal(viewer.revision,shared.revision);
    }
  }
  const preparing=await get(host,quarterControls,'POST',{action:'next_match',revision:shared.revision,playbackMode:'manual'});
  assert.ok(preparing.preMatch);
  assert.deepEqual(Object.keys(preparing.preMatch.opponent).sort(),['countryCode','name','teamCode']);
  assert.equal((await request(host,quarterControls,'POST',{
    action:'kickoff_prepared',revision:preparing.revision,playbackMode:'manual',
  })).data.code,'MANAGERS_NOT_READY');
  for(const [id,owner] of owners) {
    const path='/sessions/'+id+'/simulate';
    const viewer=await get(owner,path+'/state');
    assert.equal(viewer.preMatch.revision,preparing.preMatch.revision);
    const next=await get(owner,path+'/tactics','POST',{revision:preparing.preMatch.revision,
      ...(id===quarter.sessionId?{style:'defensive',playstyle:'low_block'}:{})});
    assert.equal(next.preMatch.ready,true);
  }
  const readyForLeg2=await get(host,quarterDraft+'/simulate/state');
  const leg2=await get(host,quarterControls,'POST',{action:'kickoff_prepared',revision:readyForLeg2.revision,playbackMode:'manual'});
  assert.equal(leg2.activeMindset,'defensive');
  assert.equal(leg2.preMatch,undefined);
  assert.equal((await request(host,quarterDraft+'/simulate/tactics','POST',{revision:preparing.preMatch.revision})).data.code,'TACTICS_LOCKED');
  assert.deepEqual((await get(host,quarterDraft+'/simulate/replays')).rounds[0].matches,leg1.roundMatches);
  assert.equal(leg2.roundMatches[0].aggregate.leg,2);
  for(const match of leg1.roundMatches) {
    const reverse=leg2.roundMatches.find(m=>m.homeId===match.awayId&&m.awayId===match.homeId);
    assert.ok(reverse);
    for(const [first,second] of [['home','away'],['away','home']]) {
      if(owners.has(match[first+'Id'])) continue;
      assert.deepEqual(match[first+'Tactics'],reverse[second+'Tactics']);
      assert.equal(match.metrics[first].playstyle,reverse.metrics[second].playstyle);
      assert.equal(match.pitch[first].mindset,reverse.pitch[second].mindset);
    }
  }
  assert.equal(leg2.playbackIndex,0);
  assert.deepEqual(leg2.skippedMatchIds,[]);
  assert.equal(leg2.playbackMatchId,
    leg2.roundMatches.find(match=>match.homeId===quarter.sessionId||match.awayId===quarter.sessionId).matchId);

  let semis=leg2;
  for(let step=0;step<leg2.playbackCount;step++) {
    semis=await get(host,quarterControls,'POST',{action:'next_match',revision:semis.revision});
  }
  assert.equal(semis.roundMatches[0].stageId,'SF');
  assert.equal(semis.roundMatches[0].aggregate.leg,1);
  assert.deepEqual((await get(host,quarterDraft+'/simulate/replays')).rounds.slice(0,2)
    .map(r=>r.matches[0].aggregate.leg),[1,2]);
  assert.deepEqual(await get(host,quarterPath+'/leave','POST'),{left:true});
  assert.equal((await request(host,quarterDraft)).status,404);
  const takeover=await get(peers[0],'/sessions/'+joins[0].sessionId+'/simulate/state');
  assert.equal(takeover.canControl,true);
  assert.equal(takeover.playbackCount,semis.playbackCount);
  assert.deepEqual(takeover.roundMatches,semis.roundMatches);
  await get(peers[0],quarterPath+'/dissolve','POST');
  assert.equal((await request(peers[1],quarterPath)).status,404);
  assert.equal((await request(peers[1],'/sessions/'+joins[1].sessionId)).status,404);

  // A legal move to an empty slot frees the source and refreshes the currently rolled pool.
  const scout=token();
  const deck=['worldcup/1998/wc:T-30','worldcup/2010/wc:T-73'];
  for(const [mode,freeSquadIds] of [['standard',deck],['free',[deck[0],deck[0]]],['free',['ucl/nonexistent']]]) {
    assert.equal((await request(scout,'/sessions','POST',{competition:'worldcup',mode,freeSquadIds})).status,400);
  }
  const pendingFree=await get(scout,'/sessions','POST',{competition:'worldcup',mode:'free',freeSquadIds:deck,deferFirstDraw:true});
  assert.equal(pendingFree.setupLocked,false);
  assert.equal(pendingFree.currentDraw,null);
  const firstFree=await get(scout,`/sessions/${pendingFree.sessionId}/roll`,'POST',{
    rerollKind:'initial',randomShortlistedSquad:true,includePreview:true,revision:pendingFree.draftRevision,
  });
  assert.equal(firstFree.setupLocked,true);
  assert.ok(deck.includes(firstFree.currentDraw.squad.squad_id));
  assert.ok(firstFree.currentDraw.previewSquads.every(squad=>deck.includes(squad.squad_id)));
  assert.equal((await request(scout,`/sessions/${pendingFree.sessionId}/roll`,'POST',{
    rerollKind:'another_team',revision:firstFree.draftRevision,
  })).status,400);
  const free=await get(scout,'/sessions','POST',{competition:'worldcup',mode:'free',formation:'4-3-3',freeSquadIds:deck});
  assert.equal(free.currentDraw.squad.squad_id,deck[0]);
  assert.deepEqual(free.freeSquads.map(squad=>squad.squad_id),deck);
  const freePath='/sessions/'+free.sessionId;
  const france=await get(scout,freePath);
  const zidane=france.currentDraw.cards.find(c=>c.player_name==='Zinedine Zidane');
  const zidaneAtAM=await get(scout,freePath+'/picks','POST',{cardId:zidane.card_id,slotIndex:7,revision:france.draftRevision});
  assert.equal(zidaneAtAM.currentDraw,null);
  const franceAgain=await rollTurn(scout,freePath);
  assert.equal(franceAgain.currentDraw.squad.squad_id,deck[0]);
  assert.deepEqual(franceAgain.currentDraw.eligibleSlotIndicesByCard[zidane.card_id],[]);
  const spain=await get(scout,freePath+'/roll','POST',{
    rerollKind:'initial',manualSquadId:'worldcup/2010/wc:T-73',revision:franceAgain.draftRevision,
  });
  const iniesta=spain.currentDraw.cards.find(c=>c.player_name==='Andrés Iniesta');
  assert.equal(spain.slots[7].card.card_id,zidane.card_id);
  const moveSlots=(from,to,revision)=>({fromSlotIndex:from,toSlotIndex:to,revision});
  assert.deepEqual(spain.currentDraw.eligibleSlotIndicesByCard[iniesta.card_id].filter(i=>i===6||i===7),[6]);
  assert.equal((await request(scout,freePath+'/slots/swap','POST',moveSlots(7,5,spain.draftRevision))).data.code,'SLOT_INCOMPATIBLE');
  const moved=await get(scout,freePath+'/slots/swap','POST',moveSlots(7,6,spain.draftRevision));
  assert.equal(moved.slots[7].card,null);
  assert.equal(moved.slots[7].pickOrder,null);
  assert.equal(moved.slots[6].card.card_id,zidane.card_id);
  assert.equal(moved.slots[6].pickOrder,1);
  assert.deepEqual(moved.currentDraw.eligibleSlotIndicesByCard[iniesta.card_id].filter(i=>i===6||i===7),[7]);
  const pair=await get(scout,freePath+'/picks','POST',{slotIndex:7,cardId:iniesta.card_id,revision:moved.draftRevision});
  const switched=await get(scout,freePath+'/slots/swap','POST',moveSlots(7,6,pair.draftRevision));
  assert.equal(switched.slots[6].card.card_id,iniesta.card_id);
  assert.equal(switched.slots[7].card.card_id,zidane.card_id);
  assert.equal(switched.slots[6].pickOrder,2);
  assert.equal(switched.telemetry.filledCount,2);
  const otherXI=await get(scout,'/sessions','POST',{competition:'worldcup',mode:'free',formation:'4-3-3'});
  const otherPath='/sessions/'+otherXI.sessionId;
  const otherFrance=await get(scout,otherPath+'/roll','POST',{
    rerollKind:'initial',manualSquadId:france.currentDraw.squad.squad_id,revision:otherXI.draftRevision,
  });
  const otherPick=await get(scout,otherPath+'/picks','POST',{
    cardId:zidane.card_id,slotIndex:7,revision:otherFrance.draftRevision,
  });
  const otherSpain=await get(scout,otherPath+'/roll','POST',{
    rerollKind:'initial',manualSquadId:spain.currentDraw.squad.squad_id,revision:otherPick.draftRevision,
  });
  const alonso=otherSpain.currentDraw.cards.find(c=>c.player_name==='Xabi Alonso');
  const incompatiblePair=await get(scout,otherPath+'/picks','POST',{
    cardId:alonso.card_id,slotIndex:6,revision:otherSpain.draftRevision,
  });
  const incompatibleSwap=await request(scout,otherPath+'/slots/swap','POST',moveSlots(7,6,incompatiblePair.draftRevision));
  assert.equal(incompatibleSwap.data.code,'SLOT_INCOMPATIBLE');
  assert.equal((await get(scout,otherPath)).draftRevision,incompatiblePair.draftRevision);
  const results=await Promise.all(Array.from({length:9},(_,i)=>request(token(),'/disputes','POST',{
    cardId:detail.cards[0].card_id,reasonCategory:'other',comment:'Check archive evidence.',
  },{'X-Forwarded-For':'192.0.2.'+(i+1)})));
  assert.equal(results.filter(r=>r.status===202).length,8);
  assert.equal(Number(results.find(r=>r.status===429)?.headers.get('retry-after'))>0,true);
  await stop();
  server=createApp({...opts,trustedProxies:['127.0.0.1']});
  await start();
  const forwarded=await Promise.all(Array.from({length:9},(_,i)=>request(token(),'/disputes','POST',{
    cardId:detail.cards[0].card_id,reasonCategory:'other',comment:'Verify proxy limits.',
  },{'X-Forwarded-For':'192.0.2.'+(i+1)+', 198.51.100.1'})));
  assert.equal(forwarded.filter(r=>r.status===202).length,8);
  assert.equal(forwarded.filter(r=>r.status===429).length,1);
  assert.equal((await request(token(),'/disputes','POST',{
    cardId:detail.cards[0].card_id,reasonCategory:'other',comment:'Verify another client gets a separate limit.',
  },{'X-Forwarded-For':'198.51.100.2'})).status,202);
});

test('a registered league uses the calibrated engine, persists halftime and carries teams into the next season',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fca-league-test-'));
  const options={statePath:join(dir,'game.sqlite'),recapOptions:{mongoUri:'',redisUrl:''},
    leagueDefinitions:[{id:'test-league',name:'Catalog test league',competition:'premierLeague',
      filename:'UCL_Player_Dataset.sqlite',editionYear:2025,teamCount:5}]};
  let server=createApp(options);
  async function start() {
    server.listen(0,'127.0.0.1');await once(server,'listening');
    origin='http://127.0.0.1:'+server.address().port;
  }
  async function stop() {if(server.listening) {server.close();await once(server,'close');}}
  t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
  await start();
  const owner=token(), stranger=token();
  const boot=await get(owner,'/bootstrap');
  assert.deepEqual(boot.leagues.map(league=>[league.id,league.teamCount,league.legs]),[['archive',12,2],['test-league',5,2]]);
  assert.equal((await request(owner,'/sessions','POST',{competition:'worldcup',leagueId:'test-league'})).status,400);
  assert.equal((await request(owner,'/sessions','POST',{competition:'ucl',simulationPreset:'invalid'})).status,400);
  const league=await get(owner,'/sessions','POST',{competition:'ucl',leagueId:'test-league',simulationPreset:'skillful',editableTactics:true});
  const path='/sessions/'+league.sessionId;
  assert.equal((await request(owner,path+'/next-season','POST')).status,409);
  const lineup=await draft(owner,league.sessionId);
  assert.equal(lineup.telemetry.filledCount,11);
  assert.equal(lineup.featuredSquad.edition_year,2025);
  assert.equal(lineup.simulationPreset,'skillful');
  const scout=await get(owner,path+'/practice');
  assert.equal(scout.phase,'scouting');
  assert.ok(scout.advice.length>0 && Math.abs(Object.values(scout.odds).reduce((a,b)=>a+b)-1)<1e-9);
  const revision=lineup.draftRevision;
  const openingTactics={formation:scout.formations.at(-1),style:'defensive',playstyle:'long_ball_counter'};
  assert.equal((await request(owner,path+'/practice','POST',{action:'kickoff',revision,...openingTactics,formation:'4-8-4'})).status,400);
  const half=await get(owner,path+'/practice','POST',{action:'kickoff',revision,...openingTactics});
  assert.equal(half.match.duration,45);
  assert.equal(half.phase,'halftime');
  assert.deepEqual(half.openingTactics,openingTactics);
  assert.equal(half.match.homeTactics.formation,openingTactics.formation);
  assert.equal(half.match.metrics.home.playstyle,openingTactics.playstyle);
  assert.equal((await request(stranger,path+'/practice')).status,404);
  await stop();
  server=createApp(options);await start();
  assert.deepEqual(await get(owner,path+'/practice'),half);
  assert.equal((await request(owner,path+'/practice','POST',{action:'resume',revision,style:'defensive',playstyle:'tiki_taka'})).status,400);
  const practice=await get(owner,path+'/practice','POST',{action:'resume',revision,style:'defensive',playstyle:'low_block',
    formation:lineup.formation});
  assert.equal(practice.phase,'complete');
  assert.equal(practice.match.duration,90);
  assert.deepEqual(practice.match.events.filter(event=>event.minute<=45),half.match.events);
  assert.equal(practice.halftimePlaystyle,'low_block');
  assert.equal(practice.halftimeMindset,'defensive');
  assert.deepEqual(await get(owner,path+'/practice','POST',{action:'resume',revision}),practice);
  assert.equal((await get(owner,path)).draftRevision,revision);
  const kickoff=await get(owner,path+'/simulate/start','POST',{revision});
  assert.equal(kickoff.engineVersion,tacticsEngineVersion);
  assert.equal(kickoff.simulationPreset,'skillful');
  assert.equal(kickoff.season.name,'Catalog test league');
  assert.equal(kickoff.totalPlannedMatches,8);
  assert.equal(kickoff.roundMatches.length,2);
  const analysis=await get(owner,path+'/tactics?style=defensive&playstyle=low_block');
  assert.ok(analysis.historical.aggregate.matches>0);
  assert.ok(Math.abs(Object.values(analysis.odds).reduce((sum,value)=>sum+value)-1)<1e-9);
  const preparing=await get(owner,path+'/simulate/advance','POST',{action:'next_match',revision:kickoff.revision,playbackMode:'manual'});
  const saved=await get(owner,path+'/simulate/tactics','POST',{revision:preparing.preMatch.revision,style:'defensive',playstyle:'low_block'});
  const advanced=await get(owner,path+'/simulate/advance','POST',{action:'kickoff_prepared',revision:saved.revision,playbackMode:'manual'});
  assert.deepEqual((await get(owner,path+'/simulate/replays')).rounds[0].matches,kickoff.roundMatches);
  assert.equal(advanced.currentMatchIndex,kickoff.currentMatchIndex+1);
  await stop();
  server=createApp(options);await start();
  const resumed=await get(owner,path+'/simulate/state');
  assert.equal(resumed.startedAt,advanced.startedAt);
  assert.deepEqual(resumed.roundMatches,advanced.roundMatches);
  const automatic=await get(owner,path+'/simulate/advance','POST',{action:'next_match',revision:resumed.revision,playbackMode:'automatic'});
  assert.equal(automatic.preMatch,undefined);
  const end=await get(owner,path+'/simulate/advance','POST',{action:'skip_to_end',revision:automatic.revision});
  assert.equal(end.phase,'completed');
  assert.equal(end.playbackResetRevision,end.revision);
  assert.equal(end.season.matchesTogether,8);
  assert.ok(end.fullStandingsRows.every(row=>row.played===8));
  const history=await get(owner,path+'/simulate/replays');
  assert.equal(history.rounds.length,10);
  for(const match of history.rounds.flatMap(round=>round.matches)) for(const team of ['home','away']) {
    const goals=match.events.filter(event=>event.side===team&&['goal','penalty_goal'].includes(event.type));
    assert.equal(goals.length,match[team+'Goals']);
    assert.ok(goals.every(event=>event.cardId));
    assert.ok(match.metrics[team].shotsOnTarget>=goals.length);
  }
  const next=await get(owner,path+'/next-season','POST');
  assert.deepEqual(next.draftedPlayerIds,lineup.draftedPlayerIds);
  assert.equal(next.startingFamiliarity,8);
  assert.equal((await get(owner,path+'/next-season','POST')).sessionId,next.sessionId);
  const nextPath='/sessions/'+next.sessionId;
  const again=await get(owner,nextPath+'/simulate/start','POST',{revision:next.draftRevision});
  const againEnd=await get(owner,nextPath+'/simulate/advance','POST',{action:'skip_to_end',revision:again.revision});
  assert.equal(againEnd.season.matchesTogether,16);
  assert.deepEqual(new Set(againEnd.fullStandingsRows.map(team=>team.teamName)),
    new Set(end.fullStandingsRows.map(team=>team.teamName)));
  assert.deepEqual(await get(owner,path+'/simulate/replays'),history);
});

test('domestic catalogs browse and simulate the selected real edition without changing cup records',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fca-domestic-test-'));
  const options={statePath:join(dir,'game.sqlite'),recapOptions:{mongoUri:'',redisUrl:''}};
  let server=createApp(options);
  async function start() {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    origin='http://127.0.0.1:'+server.address().port;
  }
  async function stop() {if(server.listening) {server.close();await once(server,'close');}}
  t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
  await start();
  const owner=token();
  const boot=await get(owner,'/bootstrap');
  const catalog=boot.leagues.filter(league=>league.editions);
  assert.deepEqual(catalog.map(league=>league.id),['premier-league','la-liga','ligue-1','bundesliga','serie-a']);
  assert.ok(catalog.every(league=>league.editions.filter(edition=>!edition.historical&&!edition.inProgress).length===14
    &&league.editionYear===2027&&league.inProgress));
  assert.deepEqual(catalog.map(league=>league.editions.at(-1).editionYear),[1889,1929,1933,1964,1930]);
  const pickLeague={competition:'ucl',leagueId:'ligue-1',leagueEditionYear:2020,seed:'historical-france'};
  assert.equal((await request(owner,'/sessions','POST',{...pickLeague,leagueEditionYear:1800})).status,400);
  const founding={competition:'ucl',leagueId:'premier-league',leagueEditionYear:1889};
  const old=await get(owner,'/archive/squads?competition=ucl&catalogId=premier-league&editionYear=1889');
  const preston=old.items.find(squad=>squad.team_name==='Preston North End');
  assert.ok(preston);
  assert.equal((await request(owner,'/sessions','POST',founding)).status,400);
  assert.equal((await request(owner,'/sessions','POST',{...founding,leagueClubId:'incorrect'})).status,400);
  const clubSetup=await get(owner,'/sessions','POST',{...founding,leagueClubId:preston.squad_id,seed:'preston-season'});
  const clubPath='/sessions/'+clubSetup.sessionId;
  assert.equal(clubSetup.historicalClub,true);
  const clubFriendly=await get(owner,clubPath+'/practice','POST',{action:'kickoff',revision:clubSetup.draftRevision});
  assert.equal(clubFriendly.match.homeTeamName,preston.team_name);
  assert.equal(clubFriendly.match.duration,45);
  assert.notEqual(clubFriendly.match.awayTeamName,preston.team_name);
  const clubMatch=await get(owner,clubPath+'/simulate/start','POST',{revision:clubSetup.draftRevision});
  const clubFinish=await get(owner,clubPath+'/simulate/advance','POST',{action:'skip_to_end',revision:clubMatch.revision});
  assert.equal(clubFinish.phase,'completed');
  assert.equal(clubFinish.currentMatchIndex,22);
  assert.equal(clubFinish.record.points,clubFinish.record.wins*2+clubFinish.record.draws);
  const current=await get(owner,'/sessions','POST',{competition:'ucl',leagueId:'bundesliga'});
  assert.equal(current.season.editionYear,2027);
  const currentXI=await draft(owner,current.sessionId);
  assert.ok(currentXI.slots.every(slot=>slot.card?.edition_year===2027&&slot.card.competition==='bundesliga'));
  const latestClubs=await get(owner,'/archive/squads?competition=ucl&catalogId=bundesliga&editionYear=2027');
  const currentClub=await get(owner,'/sessions','POST',{competition:'ucl',leagueId:'bundesliga',leagueClubId:latestClubs.items[0].squad_id});
  const currentAnalysis=await get(owner,'/sessions/'+currentClub.sessionId+'/tactics');
  assert.ok(currentAnalysis.historical.aggregate.matches>0);
  assert.ok(Math.abs(Object.values(currentAnalysis.odds).reduce((sum,value)=>sum+value)-1)<1e-9);
  const clubKickoff=await get(owner,'/sessions/'+currentClub.sessionId+'/simulate/start','POST',{revision:currentClub.draftRevision});
  assert.equal(clubKickoff.totalPlannedMatches,34);
  const catalogQuery='/archive/squads?competition=ucl&catalogId=ligue-1&editionYear=2020';
  const edition=await get(owner,catalogQuery);
  assert.equal(edition.total,20);
  const psg=edition.items.find(squad=>squad.team_id==='tm:583');
  assert.equal(psg.played_matches,27);
  const detail=await get(owner,'/archive/squads/'+encodeURIComponent(psg.squad_id));
  assert.ok(detail.cards.every(card=>card.competition==='ligue-1'&&card.edition_year===2020));
  assert.equal(detail.tactics.shot_matches,27);
  assert.equal((await request(owner,'/sessions','POST',{...pickLeague,leagueEditionYear:2021,leagueClubId:psg.squad_id})).status,400);
  assert.equal((await request(owner,'/sessions','POST',{...pickLeague,leagueId:'serie-a',leagueClubId:psg.squad_id})).status,400);
  assert.equal((await request(owner,'/sessions','POST',{...pickLeague,mode:'free',leagueClubId:psg.squad_id})).status,400);
  const managed=await get(owner,'/sessions','POST',{...pickLeague,leagueClubId:psg.squad_id});
  assert.equal(managed.historicalClub,true);
  assert.equal(managed.status,'ready_to_simulate');
  assert.equal(managed.featuredSquad.squad_id,psg.squad_id);
  const managedPath='/sessions/'+managed.sessionId;
  const managedStart=await get(owner,managedPath+'/simulate/start','POST',{revision:managed.draftRevision});
  assert.equal(managedStart.season.editionYear,2020);
  assert.equal(managedStart.totalPlannedMatches,27);
  const managedEnd=await get(owner,managedPath+'/simulate/advance','POST',{action:'skip_to_end',revision:managedStart.revision});
  const psgStanding=managedEnd.fullStandingsRows.find(row=>row.isUserTeam);
  assert.equal(psgStanding.teamName,psg.team_name);
  assert.equal(psgStanding.played,27);
  const managedSticker=await get(owner,managedPath+'/sticker');
  assert.equal(managedSticker.featuredTeamName,psg.team_name);
  assert.equal(managedSticker.finalLeaguePosition,psgStanding.rank);
  const album=await get(owner,'/album?competition=ucl');
  let state=await get(owner,'/sessions','POST',pickLeague);
  const path='/sessions/'+state.sessionId;
  assert.equal(state.season.matches,279);
  assert.equal(state.season.scheduledMatches,380);
  const initial=await get(owner,path+'/roll','POST',{rerollKind:'initial',revision:state.draftRevision});
  state=await get(owner,path+'/roll','POST',{rerollKind:'another_team',revision:initial.draftRevision});
  assert.notEqual(state.currentDraw.squad.team_id,initial.currentDraw.squad.team_id);
  assert.equal(state.currentDraw.squad.edition_year,2020);
  assert.equal((await request(owner,path+'/roll','POST',{rerollKind:'another_edition',revision:state.draftRevision})).status,409);
  const lineup=await draft(owner,state.sessionId);
  assert.ok(lineup.slots.every(slot=>slot.card.edition_year===2020&&slot.card.competition==='ligue-1'));
  assert.equal(new Set(lineup.slots.map(slot=>slot.card.player_id)).size,11);
  const scout=await get(owner,path+'/practice');
  assert.equal(scout.opponent.edition,'2019/20');
  const started=await get(owner,path+'/simulate/start','POST',{revision:lineup.draftRevision});
  assert.equal(started.season.edition,'2019/20');
  const done=await get(owner,path+'/simulate/advance','POST',{action:'skip_to_end',revision:started.revision});
  assert.equal(done.phase,'completed');
  assert.equal(done.fullStandingsRows.reduce((n,row)=>n+row.played,0),558);
  assert.ok(done.fullStandingsRows[0].points/done.fullStandingsRows[0].played>=
    done.fullStandingsRows[1].points/done.fullStandingsRows[1].played);
  const results=await get(owner,path+'/simulate/replays');
  assert.equal(results.rounds.flatMap(round=>round.matches).length,279);
  assert.deepEqual(await get(owner,'/album?competition=ucl'),album);
  await stop();
  server=createApp(options);await start();
  assert.deepEqual(await get(owner,path+'/simulate/replays'),results);
  const next=await get(owner,path+'/next-season','POST');
  assert.equal(next.season.editionYear,2020);
  assert.equal(next.startingFamiliarity,done.season.matchesTogether);
  assert.deepEqual(next.draftedPlayerIds,lineup.draftedPlayerIds);
});

test('league Free Mode and room members draft from the selected season and play that league',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fca-league-modes-'));
  let now=Date.now();
  const server=createApp({statePath:join(dir,'game.sqlite'),clock:()=>now,recapOptions:{mongoUri:'',redisUrl:''}});
  t.after(async()=>{
    server.close();
    await once(server,'close');
    rmSync(dir,{recursive:true,force:true});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const league={competition:'ucl',leagueId:'la-liga',leagueEditionYear:2025};
  const owner=token();
  const {showcaseLineups}=await get(owner,'/bootstrap');
  assert.equal(showcaseLineups.leagues.cards.length,11);
  assert.ok(showcaseLineups.leagues.cards.every(({card})=>card.competition==='ucl'));
  const archiveLeague=await get(owner,'/archive/squads?competition=ucl&catalogId=archive');
  assert.ok(archiveLeague.items.length>0&&archiveLeague.items.every(squad=>squad.squad_id.startsWith('ucl/')));
  const listing='/archive/squads?competition=ucl&catalogId=la-liga&playable=true&editionYear=';
  const {items}=await get(owner,listing+2025);
  const {items:[otherEdition]}=await get(owner,listing+2024);
  const mode={...league,mode:'free',aiTacticsSource:'historical'};
  assert.equal((await request(owner,'/sessions','POST',{...mode,freeSquadIds:[otherEdition.squad_id]})).status,400);
  const squad=items.find(s=>s.team_name.includes('Real Madrid'))??items[0];
  const detail=await get(owner,'/archive/squads/'+encodeURIComponent(squad.squad_id));
  const formation=detail.compatibleFormations[0];
  let free=await get(owner,'/sessions','POST',{...mode,formation,freeSquadIds:[squad.squad_id],deferFirstDraw:true});
  const freePath='/sessions/'+free.sessionId;
  assert.equal(free.currentDraw,null);
  assert.equal((await request(owner,freePath+'/roll','POST',{rerollKind:'initial',manualSquadId:otherEdition.squad_id,
    revision:free.draftRevision})).status,400);
  free=await get(owner,freePath+'/roll','POST',{rerollKind:'initial',revision:free.draftRevision});
  assert.equal(free.currentDraw.squad.squad_id,squad.squad_id);
  const cards=assignRoles(FORMATIONS[formation].slots,free.currentDraw.cards);
  for(const [slotIndex,card] of cards.entries()) {
    assert.ok(card);
    if(slotIndex) free=await rollTurn(owner,freePath);
    free=await get(owner,freePath+'/picks','POST',{revision:free.draftRevision,cardId:card.card_id,slotIndex});
    assert.equal(free.currentDraw,null);
  }
  const solo=await get(owner,freePath+'/simulate/start','POST',{revision:free.draftRevision});
  assert.equal(solo.season.editionYear,2025);
  assert.equal(solo.totalPlannedMatches,38);
  assert.ok(solo.roundMatches.some(match=>match.awayTactics.tacticsSource==='Historical tactics dataset'||
    match.homeTactics.tacticsSource==='Historical tactics dataset'));

  const host=token(), guest=token();
  const roomInput={...league,roomName:'La Liga friends',pickSeconds:20,password:'local test',difficulty:'from_memory',aiTacticsSource:'historical'};
  assert.equal((await request(host,'/friends/rooms','POST',{...roomInput,start:'FINAL'})).status,400);
  assert.equal((await request(host,'/friends/rooms','POST',{...roomInput,leagueId:'premier-league',leagueEditionYear:1889})).status,400);
  const room=await get(host,'/friends/rooms','POST',roomInput);
  const roomPath='/friends/rooms/'+room.roomCode;
  const member=await get(guest,roomPath+'/join','POST',{password:roomInput.password});
  const paths=[room.sessionId,member.sessionId].map(id=>'/sessions/'+id);
  assert.deepEqual(member.season,room.season);
  assert.equal(member.aiTacticsSource,'historical');
  assert.equal(member.season.editionYear,2025);
  const ready={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
  await get(host,roomPath+'/ready','POST',{...ready,teamName:'Home League XI'});
  await get(guest,roomPath+'/ready','POST',{...ready,teamName:'Away League XI'});
  await get(host,roomPath+'/start-draft','POST');
  now+=20_001;
  const afterTimeout=await get(guest,roomPath);
  assert.equal(afterTimeout.lastPick.isAuto,true);
  assert.equal(afterTimeout.turnSessionId,member.sessionId);
  for(let i=1;i<22;i++) {
    const side=i%2, player=side?guest:host;
    const draft=await rollTurn(player,paths[side]);
    assert.ok(draft.currentDraw.cards.every(card=>card.competition==='la-liga'&&card.edition_year===2025&&card.ovr===0));
    const card=draft.currentDraw.cards.find(c=>draft.currentDraw.eligibleSlotIndicesByCard[c.card_id]?.length);
    await get(player,paths[side]+'/picks','POST',{revision:draft.draftRevision,cardId:card.card_id,
      slotIndex:draft.currentDraw.eligibleSlotIndicesByCard[card.card_id][0]});
  }
  const xi=await get(host,paths[0]);
  const roomBeforePractice=await get(guest,roomPath);
  const friendly=await get(guest,paths[1]+'/practice');
  const half=await get(guest,paths[1]+'/practice','POST',{action:'kickoff',revision:friendly.draftRevision});
  assert.equal(half.match.homeTeamName,'Away League XI');
  assert.deepEqual({...await get(guest,roomPath),serverTime:roomBeforePractice.serverTime},roomBeforePractice);
  const started=await get(host,paths[0]+'/simulate/start','POST',{revision:xi.draftRevision});
  const viewing=await get(guest,paths[1]+'/simulate/state');
  assert.deepEqual(started.roundMatches,viewing.roundMatches);
  assert.equal(viewing.canControl,false);
  assert.equal(viewing.currentMatchIndex,1);
  assert.equal(viewing.totalPlannedMatches,38);
  assert.equal(viewing.fullStandingsRows.find(row=>row.isUserTeam).squadId,member.sessionId);
  const next=await get(host,paths[0]+'/simulate/advance','POST',{action:'skip_round',revision:started.revision});
  assert.equal(next.currentMatchIndex,2);
  assert.equal((await get(guest,paths[1]+'/simulate/state')).currentMatchIndex,1);
  const final=await get(guest,paths[1]+'/simulate/advance','POST',{action:'skip_to_end',revision:viewing.revision});
  const stillWatching=await get(host,paths[0]+'/simulate/state');
  assert.equal(stillWatching.currentMatchIndex,2);
  assert.equal(stillWatching.revision,next.revision);
  assert.equal((await request(host,paths[0]+'/sticker')).status,409);
  const done=await get(host,paths[0]+'/simulate/advance','POST',{action:'skip_to_end',revision:next.revision});
  assert.equal(final.championName,done.championName);
  assert.ok(final.fullStandingsRows.every(row=>row.played===38));
  for(const [index,manager] of [host,guest].entries()) {
    const result=await get(manager,paths[index]+'/sticker');
    assert.equal(result.leagueId,'la-liga');
    assert.equal(result.leagueName,'La Liga');
    assert.equal(result.finalLeaguePosition,final.fullStandingsRows.find(row=>row.squadId===result.stickerId).rank);
  }
});

test('international cups use their own archives, ranges, campaign formats, replays, and stickers',async t=>{
  let now=Date.now();
  const server=createApp({statePath:':memory:',clock:()=>now,recapOptions:{mongoUri:'',redisUrl:''},
    communityOptions:{mongoUri:'',resendKey:''}});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const host=token(),guest=token();
  const bootstrap=await get(host,'/bootstrap');
  const range={from:2024,to:2024};
  const expectedRatings={
    euro:{2024:94},worldcup:{2026:89},ucl:{2024:92,2025:92,2026:90,2027:90},
    'la-liga':{2023:90,2024:94,2025:93,2026:91,2027:91},
  };
  const spain=bootstrap.showcaseLineups.euro;
  assert.equal(spain.cards.find(({role})=>role==='RW').card.player_name,'Lamine Yamal');
  const showcaseDetails=await Promise.all(Object.values(bootstrap.showcaseLineups)
    .map(({squadId})=>get(host,'/archive/squads/'+encodeURIComponent(squadId))));
  for(const {cards,compatibleFormations} of showcaseDetails) {
    for(const formation of Object.keys(FORMATIONS)) {
      const lineup=buildShowcaseLineup(cards,formation);
      assert.equal(Boolean(lineup),compatibleFormations.includes(formation));
      if(!lineup) continue;
      assert.equal(new Set(lineup.map(({card})=>card.player_id)).size,11);
      assert.ok(lineup.every(slot=>playsRole(slot.card,slot)));
    }
  }
  for(const [catalog,years] of Object.entries(expectedRatings)) {
    const team=catalog==='worldcup'||catalog==='euro'?'Spain':'FC Barcelona';
    const competition=catalog==='la-liga'?'ucl':catalog;
    const {items}=await get(host,`/archive/squads?competition=${competition}&catalogId=${catalog}&search=${encodeURIComponent(team)}&pageSize=150`);
    await Promise.all(Object.entries(years).map(async ([year,ovr])=>{
      const {squad_id}=items.find(squad=>squad.edition_year===Number(year));
      const roster=await get(host,'/archive/squads/'+encodeURIComponent(squad_id));
      assert.equal(roster.cards.find(card=>card.player_name==='Lamine Yamal').ovr,ovr);
    }));
  }

  for(const [competition,editions,teams,matchCount] of [['euro',17,24,51],['copa',48,16,32]]) {
    assert.equal(bootstrap.competitions.find(item=>item.competition===competition).editionsCount,editions);
    assert.equal(bootstrap.showcaseLineups[competition].cards.length,11);
    assert.equal(bootstrap.dailyChallenges[competition].competition,competition);
    const {items,total}=await get(host,`/archive/squads?competition=${competition}&editionYear=2024`);
    assert.equal(total,teams);
    const details=await get(host,'/archive/squads/'+encodeURIComponent(items[0].squad_id));
    assert.ok(details.cards.length>=11&&details.compatibleFormations.length>0);
    assert.ok(details.cards.every(card=>card.competition===competition));
    assert.ok(Object.keys(details.tactics.formation_counts).length>0&&details.tactics.playstyles.length>0);
    const options={competition,draftRange:range,aiOpponentRange:range,aiTacticsSource:'historical'};
    assert.equal((await request(host,'/sessions','POST',{...options,draftRange:{from:2024,to:2021}})).status,400);
    const daily=await get(host,'/sessions','POST',{competition,mode:'daily',aiOpponentRange:range});
    assert.deepEqual(daily.aiOpponentRange,range);
    const lineup=await draft(host,(await get(host,'/sessions','POST',options)).sessionId);
    assert.ok(lineup.slots.every(slot=>slot.card.competition===competition&&slot.card.edition_year===2024));
    const path='/sessions/'+lineup.sessionId;
    const practice=await get(host,path+'/practice');
    assert.equal(practice.opponent.edition,'2024');
    const kickoff=await get(host,path+'/simulate/start','POST',{revision:lineup.draftRevision});
    const done=await get(host,path+'/simulate/advance','POST',{action:'skip_to_end',revision:kickoff.revision});
    assert.equal(done.phase,'completed');
    if(competition==='copa') for(const group of Map.groupBy(done.fullStandingsRows,row=>row.group).values()) {
      assert.deepEqual(group,[...group].sort((a,b)=>b.points-a.points||b.goalDifference-a.goalDifference||b.gf-a.gf));
    }
    const replays=await get(host,path+'/simulate/replays');
    const fixtures=replays.rounds.flatMap(round=>round.matches);
    assert.equal(fixtures.length,matchCount);
    assert.equal(fixtures.filter(match=>match.stageId==='THIRD').length,competition==='copa'?1:0);
    for(const match of fixtures) {
      assert.equal(match.pitch.home.lineup.length,11);
      assert.equal(match.pitch.away.lineup.length,11);
      assert.ok(match.homeTactics.tacticsSource==='Historical tactics dataset'||match.awayTactics.tacticsSource==='Historical tactics dataset');
      if(competition==='copa'&&match.stageId!=='FINAL') assert.equal(match.duration,90);
      if(match.penalties) assert.ok(match.events.some(event=>event.minute>match.duration));
    }
    assert.equal((await get(host,path+'/sticker')).competition,competition);
    assert.ok((await get(host,'/album?competition='+competition)).collectedCount>0);
    assert.ok(Array.isArray((await get(host,'/scorers?competition='+competition)).items));

    const free=await get(host,'/sessions','POST',{...options,mode:'free',deferFirstDraw:true,
      formation:details.compatibleFormations[0],freeSquadIds:[details.squad.squad_id]});
    const selected=await rollTurn(host,'/sessions/'+free.sessionId);
    assert.equal(selected.currentDraw.squad.squad_id,details.squad.squad_id);
    const room=await get(host,'/friends/rooms','POST',{...options,roomName:'Continental cup',start:'FINAL',
      editableTactics:true,aiLegTactics:'editable',pickSeconds:20});
    const roomPath='/friends/rooms/'+room.roomCode;
    const joined=await get(guest,roomPath+'/join','POST',{});
    assert.deepEqual(joined.draftRange,range);
    assert.deepEqual(joined.aiOpponentRange,range);
    assert.equal(joined.aiTacticsSource,'historical');
    const ready={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
    await get(host,roomPath+'/ready','POST',{...ready,teamName:'Home XI'});
    await get(guest,roomPath+'/ready','POST',{...ready,teamName:'Away XI'});
    await get(host,roomPath+'/start-draft','POST');
    for(let pick=0;pick<22;pick++) {
      now+=20_001;
      await get(host,roomPath);
    }
    assert.equal((await get(guest,roomPath)).status,'draft_complete');
    const hostPath='/sessions/'+room.sessionId;
    const awayPath='/sessions/'+joined.sessionId;
    const xi=await get(host,hostPath);
    assert.equal((await request(guest,awayPath+'/simulate/start','POST',{revision:xi.draftRevision})).status,403);
    const live=await get(host,hostPath+'/simulate/start','POST',{revision:xi.draftRevision});
    const watching=await get(guest,awayPath+'/simulate/state');
    assert.deepEqual(live.roundMatches,watching.roundMatches);
  }
  const oldEditions=(await get(host,'/archive/squads?competition=copa')).availableEditions;
  assert.equal(oldEditions.filter(edition=>edition.edition.startsWith('1959')).length,2);
});
