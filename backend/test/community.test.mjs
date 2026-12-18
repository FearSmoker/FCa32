import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { MongoClient } from 'mongodb';
import { createApp } from '../src/app.mjs';
import { assignRoles } from '../src/game/positions.mjs';
import { FORMATIONS } from '../../frontend/src/config/brand.ts';

const mongoUri=process.env.FCA_TEST_MONGODB_URI;
const browser=()=>({token:randomBytes(32).toString('hex'),cookie:'',device:''});

test('membership, ratings and account stickers use real MongoDB', {skip:!mongoUri,timeout:120_000}, async t=>{
  assert.match(mongoUri,/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/,'Use an isolated loopback MongoDB server.');
  const mongo=new MongoClient(mongoUri);
  const database=mongo.db('fca32_test_'+randomBytes(8).toString('hex'));
  const messages=[];
  let mailFailure=false,alertFailure=true,clock=Date.now();
  const server=createApp({statePath:':memory:',clock:()=>clock,recapOptions:{mongoUri:'',redisUrl:''},
    communityOptions:{database,publicOrigin:'https://fca32.example',resendKey:'fixture-key',
      sender:'FCa32 <play@fca32.example>',alertEmail:'admin@example.test',adminEmails:'ADMIN@example.test',
      fetcher:async (url,request)=>{
        assert.equal(url,'https://api.resend.com/emails');
        assert.equal(request.headers.Authorization,'Bearer fixture-key');
        const message={...JSON.parse(request.body),key:request.headers['Idempotency-Key']};
        messages.push(message);
        if(mailFailure) return {ok:false,status:429};
        if(message.subject.includes('suggestion')&&alertFailure) {alertFailure=false;return {ok:false,status:502};}
        return {ok:true,status:200};
      }}});
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await database.dropDatabase();
    await mongo.close();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  async function request(client,path,body,headers={}) {
    const result=await fetch(origin+'/api/v1'+path,{
      method:body===undefined?'GET':'POST',
      headers:{Authorization:'Bearer '+client.token,'Content-Type':'application/json',
        ...(client.cookie||client.device?{Cookie:[client.cookie,client.device].filter(Boolean).join('; ')}:{}),...headers},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
    const cookie=result.headers.get('set-cookie');
    if(cookie?.startsWith('__Host-fca32-device=')) client.device=cookie.split(';')[0];
    return {status:result.status,body:await result.json(),cookie};
  }
  async function get(client,path,body) {
    const result=await request(client,path,body);
    assert.ok(result.status<300,path+' '+JSON.stringify(result.body));
    return result.body;
  }
  async function link(client,email) {
    assert.equal((await request(client,'/account/sign-in',{email})).status,202);
    const message=messages.findLast(item=>item.to[0]===email.toLowerCase()&&item.subject==='Sign in to FCa32');
    const url=new URL(message.text.trim().split(/\s+/).at(-1));
    assert.equal(url.origin,'https://fca32.example');
    assert.equal(url.searchParams.get('community'),'profile');
    return new URLSearchParams(url.hash.slice(1)).get('sign-in');
  }
  async function confirm(client,token) {
    const response=await request(client,'/account/sign-in/confirm',{token});
    assert.equal(response.status,200,JSON.stringify(response.body));
    assert.match(response.cookie,/^__Host-fca32-account=[a-f\d]{64}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
    client.cookie=response.cookie.split(';')[0];
    return response.body.user;
  }
  const member=browser(), otherDevice=browser(), guest=browser(), admin=browser();
  const initial=await get(guest,'/account');
  assert.deepEqual(initial,{enabled:true,canSend:true,user:null});
  const firstToken=await link(member,'MEMBER@example.test');
  const reissued=await link(member,'member@example.test');
  assert.notEqual(firstToken,reissued);
  assert.equal((await request(member,'/account/sign-in/check',{token:firstToken})).body.code,'LINK_EXPIRED');
  assert.equal((await request(member,'/account/sign-in/confirm',{token:firstToken})).body.code,'LINK_EXPIRED');
  assert.deepEqual(await get(member,'/account/sign-in/check',{token:reissued}),{valid:true});
  assert.equal((await get(member,'/account')).user,null);
  const [accepted,reused]=await Promise.all([
    request(member,'/account/sign-in/confirm',{token:reissued}),
    request(member,'/account/sign-in/confirm',{token:reissued}),
  ]).then(results=>results.sort((a,b)=>a.status-b.status));
  assert.equal(accepted.status,200);
  assert.equal(reused.body.code,'LINK_EXPIRED');
  member.cookie=accepted.cookie.split(';')[0];
  assert.equal((await request(member,'/account/sign-in/check',{token:reissued})).body.code,'LINK_EXPIRED');
  const {id:userId}=accepted.body.user;
  const profile=await get(member,'/account/handle',{handle:'PostMatch_10'});
  assert.equal(profile.user.handle,'postmatch_10');
  assert.equal((await request(member,'/account/handle',{handle:'later'})).body.code,'HANDLE_SET');
  const sameUser=await confirm(otherDevice,await link(otherDevice,'member@example.test'));
  assert.equal(sameUser.id,userId);
  assert.equal(sameUser.handle,'postmatch_10');
  assert.equal((await confirm(admin,await link(admin,'admin@example.test'))).admin,true);
  assert.equal((await request(admin,'/account/handle',{handle:'postmatch_10'})).body.code,'HANDLE_TAKEN');
  assert.equal((await request(member,'/ratings/review')).status,403);
  assert.equal((await request(guest,'/ratings/mine')).status,401);
  const expired=await link(guest,'expired@example.test');
  const retained=await link(guest,'retain@example.test');
  mailFailure=true;
  assert.equal((await request(guest,'/account/sign-in',{email:'retain@example.test'})).body.code,'MAIL_UNAVAILABLE');
  assert.deepEqual(await get(guest,'/account/sign-in/check',{token:retained}),{valid:true});
  mailFailure=false;
  clock+=16*60_000;
  assert.equal((await request(guest,'/account/sign-in/check',{token:expired})).body.code,'LINK_EXPIRED');
  assert.equal((await request(guest,'/account/sign-in/check',{token:'bad-link'})).body.code,'LINK_EXPIRED');
  assert.equal((await request(guest,'/account/sign-in/confirm',{token:expired})).body.code,'LINK_EXPIRED');
  assert.equal(await database.collection('users').countDocuments({email:'expired@example.test'}),0);
  mailFailure=true;
  assert.equal((await request(guest,'/account/sign-in',{email:'fail@example.test'})).body.code,'MAIL_UNAVAILABLE');
  assert.equal(await database.collection('accountTokens').countDocuments({email:'fail@example.test'}),0);
  mailFailure=false;
  assert.equal((await request(guest,'/account/sign-in',{email:'x@example.test'},{Origin:'https://foreign.example'})).status,403);

  const squadId='worldcup/2022/wc:T-03';
  const archive=await get(guest,'/archive/squads/'+encodeURIComponent(squadId));
  const card=archive.cards.find(player=>player.ovr<99);
  const proposal={cardId:card.card_id,reasonCategory:'ovr_too_low',suggestedOvr:card.ovr+1,comment:'Check the match evidence.',
    evidenceUrl:'https://example.test/archive'};
  assert.equal((await request(guest,'/disputes',{...proposal,evidenceUrl:'javascript:alert(1)'})).status,400);
  const first=await get(guest,'/disputes',proposal);
  assert.equal(first.status,'queued');
  for(let i=0;i<3;i++) assert.equal((await request(guest,'/disputes',proposal)).status,202);
  const sameBrowserWithNewToken={...guest,token:browser().token};
  const fifth=await Promise.all([guest,guest,sameBrowserWithNewToken].map(device=>request(device,'/disputes',proposal)));
  assert.deepEqual(fifth.map(x=>x.status).sort(),[202,429,429]);
  assert.ok(fifth.filter(x=>x.status===429).every(x=>x.body.code==='GUEST_LIMIT'));
  assert.equal(await database.collection('ratingSuggestions').countDocuments({guestSlot:{$exists:true}}),5);
  assert.equal((await request(guest,'/ratings/'+first.id+'/support',{})).status,401);
  const memberSuggestion=await get(member,'/disputes',proposal);
  const supporterResults=await Promise.all([member,otherDevice].map(device=>get(device,'/ratings/'+first.id+'/support',{})));
  assert.ok(supporterResults.every(record=>record.supportCount===1&&record.supported));
  const publicList=await get(guest,'/ratings?catalogId=worldcup&tab=queue');
  assert.equal(publicList.items[0].id,first.id);
  assert.equal(publicList.items[0].currentOvr,card.ovr);
  assert.equal(publicList.items[0].comment,undefined);
  assert.equal(publicList.items[0].guestKey,undefined);
  assert.ok((await get(guest,'/ratings?search=%5B')).items.length===0);
  const roster={squadId,comment:'Archive lineup',evidenceUrl:'https://example.test/archive',
    players:[{name:'Example Player',position:'CM',games:2,goals:1,suggestedOvr:71,reason:'Appeared twice'}]};
  assert.equal((await request(guest,'/ratings/squads',roster)).status,401);
  const fullSquad=await get(member,'/ratings/squads',roster);
  assert.equal((await request(member,'/ratings/'+first.id+'/review',{status:'approved',note:'Verified'})).status,403);
  const privateQueue=await get(admin,'/ratings/review?tab=all');
  assert.ok(privateQueue.items.some(item=>item.id===fullSquad.id&&item.players[0].name==='Example Player'));
  assert.ok(privateQueue.items.some(item=>item.id===first.id&&item.evidenceUrl===proposal.evidenceUrl));
  assert.equal((await get(admin,'/ratings/'+first.id+'/review',{status:'under_review'})).status,'under_review');
  assert.equal((await get(admin,'/ratings/'+first.id+'/review',{status:'approved',note:'Source verified.'})).status,'approved');
  assert.equal((await request(admin,'/ratings/'+first.id+'/review',{status:'declined',note:'Later'})).status,409);
  const myWork=await get(otherDevice,'/ratings/mine?tab=all');
  assert.ok(myWork.items.some(item=>item.id===first.id&&item.reviewNote==='Source verified.'));
  assert.ok(myWork.items.some(item=>item.id===memberSuggestion.id));
  assert.ok(myWork.items.some(item=>item.id===fullSquad.id));
  assert.equal((await get(guest,'/ratings?tab=reviewed')).items[0].status,'approved');
  assert.ok(await database.collection('ratingSuggestions').findOne({_id:first.id}));
  assert.ok(messages.some(message=>message.subject==='New FCa32 ratings suggestion'));

  async function freeDraft(client,competition,selectedSquadId,leagueId) {
    const detail=await get(client,'/archive/squads/'+encodeURIComponent(selectedSquadId));
    const formation=detail.compatibleFormations[0];
    assert.ok(formation);
    let draft=await get(client,'/sessions',{competition,formation,mode:'free',manualSquadId:selectedSquadId,leagueId});
    const path='/sessions/'+draft.sessionId;
    const lineup=assignRoles(FORMATIONS[formation].slots,draft.currentDraw.cards);
    for(const [slotIndex,player] of lineup.entries()) {
      if(!draft.currentDraw) draft=await get(client,path+'/roll',{rerollKind:'initial',revision:draft.draftRevision});
      draft=await get(client,path+'/picks',{cardId:player.card_id,slotIndex,revision:draft.draftRevision});
    }
    return draft;
  }

  async function finish(client,draft,finalOnly=false) {
    assert.equal(draft.accountUserId,undefined);
    const path='/sessions/'+draft.sessionId;
    const start=await get(client,path+'/simulate/start',{revision:draft.draftRevision});
    const current=finalOnly?await get(client,path+'/simulate/advance',{action:'skip_match',revision:start.revision}):start;
    const ending=await get(client,path+'/simulate/advance',{action:finalOnly?'next_match':'skip_to_end',revision:current.revision});
    assert.equal(ending.phase,'completed');
    return get(client,path+'/sticker');
  }

  const guestDraft=await freeDraft(guest,'worldcup',squadId);
  await confirm(guest,await link(guest,'guest@example.test'));
  const guestResult=await finish(guest,guestDraft);
  assert.equal((await request(guest,'/account/stickers/'+guestResult.stickerId)).status,404);
  assert.equal((await get(guest,'/album?competition=worldcup')).collectedCount,0);

  const cup=await finish(member,await freeDraft(member,'worldcup',squadId));
  const uclSquad='ucl/2015/uefa:50080';
  const european=await finish(member,await freeDraft(member,'ucl',uclSquad));
  const archiveLeague=await finish(member,await freeDraft(member,'ucl',uclSquad,'archive'));
  assert.equal(archiveLeague.leagueId,'archive');
  const leagueIds=['premier-league','la-liga','bundesliga','serie-a','ligue-1'];
  const collected=[cup,european,archiveLeague];
  for(const leagueId of leagueIds) {
    const {items:[club]}=await get(member,'/archive/squads?catalogId='+leagueId+'&editionYear=2021&pageSize=1');
    const draft=await get(member,'/sessions',{competition:'ucl',leagueId,leagueEditionYear:2021,leagueClubId:club.squad_id});
    const result=await finish(member,draft);
    assert.equal(result.leagueId,leagueId);
    assert.ok(result.finalLeaguePosition>=1);
    collected.push(result);
  }
  for(const sticker of collected) {
    const catalogId=sticker.leagueId??sticker.competition;
    const album=await get(otherDevice,'/album?competition='+catalogId);
    assert.equal(album.collectedCount,1,catalogId);
    assert.ok(album.entries.some(item=>item.stickerId===sticker.stickerId));
    assert.equal((await get(otherDevice,'/account/stickers/'+sticker.stickerId)).stickerId,sticker.stickerId);
    assert.equal((await request(admin,'/account/stickers/'+sticker.stickerId)).status,404);
  }
  assert.equal((await get(admin,'/album?competition=ucl')).collectedCount,0);
  assert.equal((await get(otherDevice,'/bootstrap')).competitions.find(c=>c.competition==='worldcup').albumCollected,1);
  assert.ok((await get(otherDevice,'/scorers?competition=ucl')).items.length>0);

  // Timed rooms keep each player's account separate. Auto-picks exercise the normal room protocol.
  const lobby=await get(member,'/friends/rooms',{competition:'worldcup',roomName:'Membership Final',start:'FINAL',pickSeconds:20});
  const anon=browser();
  const roomPath='/friends/rooms/'+lobby.roomCode;
  const joined=await get(anon,roomPath+'/join',{});
  const ready={ready:true,formation:'4-3-3',style:'balanced',playstyle:'mid_block',revision:0};
  await get(member,roomPath+'/ready',{...ready,teamName:'Member XI'});
  await get(anon,roomPath+'/ready',{...ready,teamName:'Guest XI'});
  await get(member,roomPath+'/start-draft',{});
  const roomState=await get(member,roomPath);
  clock=roomState.turnDeadline;
  for(let i=0;i<22;i++) {
    const state=await get(member,roomPath);
    if(state.status==='draft_complete') break;
    clock=state.turnDeadline;
  }
  const hostDraft=await get(member,'/sessions/'+lobby.sessionId);
  assert.equal(hostDraft.telemetry.filledCount,11);
  const roomResult=await finish(member,hostDraft,true);
  assert.equal((await get(otherDevice,'/account/stickers/'+roomResult.stickerId)).stickerId,roomResult.stickerId);
  assert.equal((await request(anon,'/sessions/'+joined.sessionId+'/sticker')).status,409);
  const guestLive=await get(anon,'/sessions/'+joined.sessionId+'/simulate/state');
  await get(anon,'/sessions/'+joined.sessionId+'/simulate/advance',{action:'next_match',revision:guestLive.revision});
  assert.equal((await get(anon,'/sessions/'+joined.sessionId+'/sticker')).stickerId,joined.sessionId);
  assert.equal((await get(anon,'/album?competition=worldcup')).collectedCount,0);
  assert.equal((await request(otherDevice,'/account/stickers/'+joined.sessionId)).status,404);

  let daily=await get(member,'/sessions',{competition:'worldcup',mode:'daily'});
  const dailyPath='/sessions/'+daily.sessionId;
  while(daily.draftedPlayerIds.length<11) {
    daily=await get(member,dailyPath+'/roll',{rerollKind:'initial',revision:daily.draftRevision});
    const card=daily.currentDraw.cards.find(player=>daily.currentDraw.eligibleSlotIndicesByCard[player.card_id]?.length);
    assert.ok(card);
    daily=await get(member,dailyPath+'/picks',{cardId:card.card_id,revision:daily.draftRevision,
      slotIndex:daily.currentDraw.eligibleSlotIndicesByCard[card.card_id][0]});
  }
  const dailyResult=await finish(member,daily);
  assert.equal((await get(otherDevice,'/bootstrap')).dailyChallenges.worldcup.completedSessionId,dailyResult.stickerId);
  assert.equal((await request(otherDevice,dailyPath+'/sticker')).status,404);
  assert.equal((await get(otherDevice,'/account/stickers/'+dailyResult.stickerId)).stickerId,dailyResult.stickerId);
  assert.equal((await get(admin,'/bootstrap')).dailyChallenges.worldcup.completedSessionId,undefined);
  await get(otherDevice,'/account/sign-out',{});
  assert.equal((await get(otherDevice,'/account')).user,null);
  assert.equal((await request(otherDevice,'/account/stickers/'+cup.stickerId)).status,401);
  assert.equal((await get(member,'/account')).user.id,userId);

  const expectedStickers=collected.length+2;
  for(let i=0;i<50&&await database.collection('stickers').countDocuments({userId})<expectedStickers;i++) await wait(200);
  assert.equal(await database.collection('stickers').countDocuments({userId}),expectedStickers);
  assert.equal(await database.collection('stickers').countDocuments({_id:{$in:[guestResult.stickerId,joined.sessionId]}}),0);
});
