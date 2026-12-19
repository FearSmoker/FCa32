import { randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { COMPETITIONS_META, FORMATIONS, isNationalCup } from '../../../frontend/src/config/brand.ts';
import { buildShowcaseLineup } from '../../../frontend/src/config/showcaseLineup.ts';
import { PLAYSTYLES } from '../../../frontend/src/config/tactics.ts';
import { canMovePlayer } from '../../../frontend/src/config/positionRules.ts';
import { inDraftEditionRange, MAX_FREE_SQUADS } from '../../../frontend/src/config/draftOptions.ts';
import { Archive, completed, normalize } from '../db/catalog.mjs';
import { createCupRecaps } from '../db/cupRecaps.mjs';
import { createCommunity } from '../db/community.mjs';
import { createBattle } from '../battle/service.mjs';
import { loadLeagues, publicLeague, publicLeagueCatalog, selectLeagueEdition } from '../db/leagues.mjs';
import { Store, decode } from '../db/store.mjs';
import { assignRoles, playsRole } from '../game/positions.mjs';
import { appMindset, appPlaystyle, engineCard, engineCompetition, engineConfig, engineTactics, PRESET_NAMES, prepareHistories } from '../game/engine/adapter.mjs';
import { historicalCampaignTacticsVersion, sharedSeasons, tacticsEngineVersion } from '../game/engine/football-engine.mjs';
import { archivedAiTactics, originalAiTactics, OriginalTacticsUnavailable } from '../game/engine/historical-ai-tactics.mjs';
import { historicalClubTeam, managedHistoricalClubTeam } from '../game/historical-clubs.mjs';
import { historicalOutcomes, practiceFixture } from '../game/scouting.mjs';
import { chemistryDataVersion, chemistryVersion, makeTeam, OpponentPoolError, rng, shuffle, telemetry } from '../game/simulation.mjs';
import { createLeague, createTournament, cupFinish, playedBy, recordFor, roomCapacity, validStart } from '../game/tournament.mjs';
import { RequestError, check, errors, fail, sha } from '../middleware/request.mjs';

const now=()=>new Date().toISOString();
const numbered=s=>({...s,seed:s.seedNumber ? `Seed #${s.seedNumber}` : undefined});
function unratedCard(card) {
  return {
    ...card, ovr:0, pace:0, shooting:0, passing:0, dribbling:0, defending:0, physicality:0, goalkeeping:0,
    tier:undefined, tier_min:undefined, tier_max:undefined, game_ovr:undefined, archive_ovr:undefined,
    game_rating_basis:undefined, game_rating_evidence:undefined, rating_provisional:undefined, legend:undefined,
    rating_method:'hidden', rating_source:'hidden', rating_source_edition:0, rating_snapshot:'hidden',
    rating_source_player:undefined, rating_source_url:undefined, rating_match_evidence:undefined, estimated_attributes:[],
  };
}
function draftSetupLocked(s) {
  return Boolean(s.setupLocked || s.rollNumber>0 || s.draftedPlayerIds.length);
}

function draftRatingsHidden(s) {
  return s.difficulty==='from_memory'&&!s.locked&&!['simulating','completed'].includes(s.status);
}

function draftResponse(s,archive) {
  const {practice,seasonCarry,completedTournamentId,accountUserId,...publicDraft}=s;
  if(archive&&s.mode==='free'&&!publicDraft.freeSquads?.length) {
    const shortlist=savedFreeSquads(archive,s);
    if(shortlist.length) publicDraft.freeSquads=shortlist;
  }
  const draft=numbered({...publicDraft,setupLocked:draftSetupLocked(s),startingFamiliarity:seasonCarry?.matchesTogether});
  if(!draftRatingsHidden(s)) return draft;
  if(s.currentDraw) draft.currentDraw={...s.currentDraw,
    cards:s.currentDraw.cards.map(unratedCard).sort((a,b)=>a.player_name.localeCompare(b.player_name))};
  draft.slots=s.slots.map(slot=>slot.card?{...slot,card:unratedCard(slot.card)}:slot);
  draft.telemetry={...s.telemetry,overallRating:null,attackRating:null,midfieldRating:null,defenseRating:null};
  return draft;
}
const PICK_SECONDS=[0,20,30,45];
const ROOM_JOIN=/^\/friends\/rooms\/([A-Z2-9]{7})\/join$/;
const hashPassword=promisify(scrypt);
function str(value,label,max,{required=false}={}) {
  if(value===undefined&&!required) return undefined;
  check(typeof value==='string'&&value.trim().length<=max&&(!required||value.trim())&&!/[\x00-\x1F\x7F]/.test(value),`Invalid ${label}.`);
  return value.trim();
}
function int(value,label,min,max) {
  check(Number.isSafeInteger(value)&&value>=min&&value<=max,`Invalid ${label}.`);
  return value;
}
function queryInteger(params,key,fallback,max,min=1) {
  const value=params.get(key);
  if(value===null) return fallback;
  check(/^\d+$/.test(value),`Invalid ${key}.`);
  return int(Number(value),key,min,max);
}
function one(value,options,label) { check(options.includes(value),`Invalid ${label}.`); return value; }
function password(value) {
  if(value===undefined||value==='') return '';
  check(typeof value==='string'&&value.length>=4&&value.length<=72&&!/[\x00-\x1F\x7F]/.test(value),'Password must be 4–72 characters.');
  return value;
}
function roomPasswordHasher() {
  let running=0;
  const waiting=[];
  return async (secret,salt)=>{
    if(running<2) running++;
    else {
      if(waiting.length>=16) {
        const error=new RequestError(429,'RATE_LIMITED','Room password checks are busy. Try again shortly.');
        error.retryAfter=1;
        throw error;
      }
      await new Promise(resolve=>waiting.push(resolve));
    }
    try {return await hashPassword(secret,salt,32);}
    finally {
      const next=waiting.shift();
      if(next) next();
      else running--;
    }
  };
}
function setup(input,current={}) {
  const formation=input.formation??current.formation??'4-3-3', style=input.style??current.style??'balanced';
  check(typeof formation==='string'&&Object.hasOwn(FORMATIONS,formation),'Invalid formation.');
  check(typeof style==='string'&&Object.hasOwn(PLAYSTYLES,style),'Invalid mindset.');
  const options=PLAYSTYLES[style].map(([key])=>key);
  const playstyle=input.playstyle??(current.style===style?current.playstyle:undefined)??options[0];
  one(playstyle,options,'playstyle for this mindset');
  return {formation,style,playstyle,difficulty:one(input.difficulty??current.difficulty??'classic',['classic','from_memory'],'difficulty')};
}
const emptySlots=formation=>FORMATIONS[formation].slots.map(({slotIndex,role,line})=>({slotIndex,role,line,card:null,pickOrder:null}));
const draftEdits=new Map([
  ['PATCH /setup',updateSetup],['POST /roll',roll],['POST /picks',pick],['POST /slots/swap',swap],
]);
const usesTurns=room=>room.mode==='free'?Boolean(room.pickSeconds):room.pickSeconds!=null;
const needsReady=room=>usesTurns(room)||room.mode==='free';
function validateEditionRange(archive,range,label) {
  if(range==null) return undefined;
  check(typeof range==='object'&&Number.isSafeInteger(range.from)&&Number.isSafeInteger(range.to)&&range.from<=range.to&&
    archive.editions.some(e=>e.edition_year===range.from)&&archive.editions.some(e=>e.edition_year===range.to),
  `Choose available ${label} seasons in chronological order.`);
  return {from:range.from,to:range.to};
}
function validateDraftRange(archive,range,allowed) {
  if(range!=null) check(allowed,'Custom draft seasons are available for cup drafts.');
  return validateEditionRange(archive,range,'draft');
}
function campaignTactics(input) {
  const editableTactics=one(input.editableTactics??false,[false,true],'campaign tactics setting');
  const aiLegTactics=input.aiLegTactics;
  if(aiLegTactics!==undefined) {
    one(aiLegTactics,['locked','editable'],'AI repeat-fixture policy');
    check(editableTactics||aiLegTactics==='locked','Editable AI tactics require editable campaign tactics.');
  }
  const aiTacticsSource=input.aiTacticsSource===undefined?undefined:one(input.aiTacticsSource,['historical'],'AI tactics source');
  return {editableTactics,aiLegTactics,aiTacticsSource};
}
function validateLeagueTactics(league, settings, range, featuredId) {
  if(settings.aiTacticsSource!=='historical'||range||!league?.pool) return;
  const missing=league.pool.filter(squad=>squad.squad_id!==featuredId&&!originalAiTactics(squad.squad_id));
  if(missing.length) fail(422,'HISTORICAL_TACTICS_UNAVAILABLE',
    'Historical tactics are missing for '+missing.slice(0,3).map(squad=>squad.team_name).join(', ')+
    (missing.length>3?' and '+(missing.length-3)+' other clubs':'')+
    '. Choose another season or a custom AI opponent range.');
}
const availableSquad=(archive,id,{season,draftRange})=> {
  const squad=archive.byId.get(id);
  return squad&&inDraftEditionRange(squad.edition_year,draftRange)&&
    (!season?.editionYear||(squad.edition_year===season.editionYear&&squad.draft_cards>0))?squad:undefined;
};
function freeShortlist(archive,ids,draft) {
  check(Array.isArray(ids)&&ids.length>0&&ids.length<=MAX_FREE_SQUADS,`Choose 1 to ${MAX_FREE_SQUADS} Free Mode squads.`);
  const squads=ids.map(id=>typeof id==='string'&&availableSquad(archive,id,draft));
  check(squads.every(Boolean)&&new Set(ids).size===ids.length,'Choose distinct historical squads within the draft’s competition and seasons.');
  return squads;
}
function savedFreeSquads(archive,s) {
  if(s.freeSquads?.length) return s.freeSquads;
  const previous=availableSquad(archive,s.manualSquadId,s);
  return previous?[previous]:[];
}

function session(archive,input,extra={}) {
  const config=setup(input);
  const simulationPreset=one(input.simulationPreset??'realistic',PRESET_NAMES,'simulation preset');
  const tactics=campaignTactics(input);
  const draftRange=validateDraftRange(archive,input.draftRange,!extra.season&&input.mode!=='daily');
  const aiOpponentRange=validateEditionRange(archive,input.aiOpponentRange,'AI opponent');
  const filters={season:extra.season,draftRange};
  const slots=emptySlots(config.formation);
  const manualSquadId=str(input.manualSquadId,'squad ID',200);
  if(manualSquadId) check(input.mode==='free'&&availableSquad(archive,manualSquadId,filters),'Choose a valid free-mode squad.');
  let freeSquads;
  if(input.freeSquadIds!==undefined) {
    check(input.mode==='free','Squad shortlists are available in Free Mode.');
    freeSquads=freeShortlist(archive,input.freeSquadIds,filters);
    check(!manualSquadId||freeSquads.some(squad=>squad.squad_id===manualSquadId),'Choose a squad from your shortlist.');
  } else if(manualSquadId) {
    freeSquads=[archive.byId.get(manualSquadId)];
  }
  return {sessionId:randomUUID(),seed:extra.seed??str(input.seed,'seed',80)??randomBytes(8).toString('hex'),
    competition:input.competition??archive.code,mode:input.mode,...config,simulationPreset,...tactics,draftRange,aiOpponentRange,
    teamName:str(input.teamName,'team name',40)||'My XI',
    status:'pre_roll',draftedPlayerIds:[],slots,telemetry:telemetry(archive,slots),currentDraw:null,
    featuredSquad:null,rollNumber:0,draftRevision:0,createdAt:now(),...extra,
    ...(manualSquadId?{manualSquadId}:{}),...(freeSquads?{freeSquads}:{})};
}
function draftable(s,revision) {
  if(s.locked||s.status==='simulating'||s.status==='completed') fail(409,errors.state,'The line-up is locked for kickoff.');
  int(revision,'draft revision',0,Number.MAX_SAFE_INTEGER);
  if(revision!==s.draftRevision) fail(409,'STALE_DRAFT','The draft changed. Review the latest lineup and try again.');
}
function eligibility(archive,s,cards) {
  const drafted=new Set(s.draftedPlayerIds);
  const open=s.slots.filter(slot=>!slot.card);
  const present=s.slots.flatMap(slot=>slot.card?[engineCard(archive,slot.card)]:[]);
  const cfg=engineConfig(s.engineCompetition??engineCompetition(archive.code),s.simulationPreset,undefined,s.season?.editionYear);
  return {eligibleSlotIndicesByCard:Object.fromEntries(cards.map(c=>[c.card_id,
    drafted.has(c.player_id)?[]:open.filter(slot=>playsRole(c,slot)).map(slot=>slot.slotIndex)])),
    previewChemistryByCard:Object.fromEntries(cards.map(card=>{
      const candidate=engineCard(archive,card);
      return [card.card_id,present.filter(player=>player.pid!==candidate.pid&&sharedSeasons(player,candidate,cfg)>0).length];
    }))};
}
function updateSetup(archive,s,body) {
  const config=setup(body,s);
  if(config.formation!==s.formation) {
    const next=emptySlots(config.formation);
    const old=new Map(s.slots.filter(slot=>slot.card).map(slot=>[slot.card.player_id,slot]));
    const assigned=assignRoles(next,[...old.values()].map(slot=>slot.card));
    if(assigned.filter(Boolean).length!==old.size)
      fail(409,'INVALID_FORMATION','The lineup does not fit the playable roles in that formation.');
    for(const [index,card] of assigned.entries()) {
      if(card) Object.assign(next[index],{card,pickOrder:old.get(card.player_id).pickOrder});
    }
    s.slots=next;
    if(s.currentDraw) Object.assign(s.currentDraw,eligibility(archive,s,s.currentDraw.cards));
  }
  Object.assign(s,config);
  if(body.simulationPreset!==undefined) s.simulationPreset=one(body.simulationPreset,PRESET_NAMES,'simulation preset');
  s.telemetry=telemetry(archive,s.slots,s);
  if(body.teamName!==undefined) s.teamName=str(body.teamName,'team name',40,{required:true});
}
function roll(archive,s,body) {
  if(s.draftedPlayerIds.length===11) fail(409,errors.state,'Your XI is already full.');
  const action=one(body.rerollKind,['initial','another_team','another_edition'],'roll action');
  const selected=str(body.manualSquadId,'squad ID',200);
  const randomShortlisted=body.randomShortlistedSquad===true;
  check(!randomShortlisted||(s.mode==='free'&&action==='initial'&&!selected),'Choose Random or a shortlisted squad.');
  if(selected&&s.freeSquads?.length)
    check(s.freeSquads.some(squad=>squad.squad_id===selected),'Choose a squad from your shortlist.');
  if(s.mode==='free'&&s.freeSquads?.length)
    check(action==='initial','Choose a squad from your shortlist or use Random.');
  const shortlist=s.mode==='free'?savedFreeSquads(archive,s):[];
  const previous=shortlist.find(squad=>squad.squad_id===s.manualSquadId)??shortlist[0];
  const manual=selected??(!s.currentDraw?previous?.squad_id:undefined);
  check(!manual||s.mode==='free','Manual squad selection is available in free mode.');
  if(action==='initial'&&s.currentDraw&&!manual&&!randomShortlisted) return false;
  if(action!=='initial'&&!s.currentDraw) fail(409,errors.state,'Roll a squad first.');
  const rerolls=s.currentDraw&&!manual&&!randomShortlisted?s.currentDraw.rerollsRemaining-1:3;
  if(rerolls<0) fail(409,'NO_REROLLS_LEFT','No re-rolls remain for this pick.');
  const random=rng(s.seed+'|draft|'+(s.rollNumber+1)+'|'+action);
  const already=new Set(s.draftedPlayerIds);
  const open=s.slots.filter(x=>!x.card);
  const hasPick=squad=>archive.roster(squad).some(c=>!already.has(c.player_id)&&open.some(slot=>playsRole(c,slot)));
  let squad;
  let previews;
  if(randomShortlisted) {
    const candidates=shuffle(shortlist,random).filter(hasPick);
    squad=candidates[0];
    if(!squad) fail(409,errors.state,'None of your shortlisted squads can fill the remaining positions.');
    previews=candidates.slice(1,7);
  } else if(manual) {
    squad=availableSquad(archive,manual,s);
    check(squad,'Choose a valid free-mode squad.');
    if(s.currentDraw?.squad.squad_id===squad.squad_id) return false;
  } else {
    const previous=s.currentDraw?.squad;
    const fixedEdition=s.season?.editionYear??(s.draftRange?.from===s.draftRange?.to?s.draftRange?.from:undefined);
    if(fixedEdition&&action==='another_edition') fail(409,errors.state,'This draft uses a single season.');
    const pool=shuffle(archive.squads.filter(sq=>(completed(sq)||(sq.edition_status==='in_progress'&&
      (s.season?.inProgress||(!s.season&&s.mode!=='daily'&&sq.stage_reached!=='qualifying'))))&&
      inDraftEditionRange(sq.edition_year,s.draftRange)&&
      (!fixedEdition||sq.edition_year===fixedEdition)&&
      sq.squad_id!==previous?.squad_id&&open.some(slot=>archive.hasRole(sq,slot))),random);
    const candidates=action==='another_team'
      ? pool.filter(sq=>sq.team_id!==previous.team_id&&(fixedEdition||sq.edition_year!==previous.edition_year))
      : action==='another_edition'&&s.draftRange?pool.filter(sq=>sq.edition_year!==previous.edition_year):pool;
    const preferred=action==='another_edition'
      ? candidates.filter(sq=>sq.team_id===previous.team_id&&sq.edition_year!==previous.edition_year)
      : [];
    const preferredSquad=preferred.find(hasPick);
    squad=preferredSquad??candidates.find(hasPick);
    if(!squad) fail(409,errors.state,action==='another_team'
      ? 'No other eligible squad can fill your remaining positions.'
      : 'No archived squad can fill your remaining positions.');
    if(body.includePreview===true) {
      previews=[];
      for(const candidate of (preferredSquad?preferred:candidates).slice(0,24)) {
        if(candidate===squad||!hasPick(candidate)) continue;
        previews.push(candidate);
        if(previews.length===6) break;
      }
    }
  }
  const previewSquads=body.includePreview===true?previews?.map(({squad_id,team_name,team_code,country_code,edition})=>
    ({squad_id,team_name,team_code,country_code,edition})):undefined;
  const cards=archive.roster(squad);
  if(s.mode==='free') s.manualSquadId=squad.squad_id;
  s.currentDraw={rollNumber:++s.rollNumber,rerollsRemaining:rerolls,squad,cards,previewSquads,...eligibility(archive,s,cards)};
  s.featuredSquad??=squad;
  s.status='picking';
}
function pick(archive,s,body) {
  const id=str(body.cardId,'card ID',220,{required:true}), slot=s.slots[int(body.slotIndex,'slot',0,10)];
  const card=s.currentDraw?.cards.find(c=>c.card_id===id);
  check(card,'Select a card from the current draw.');
  if(s.draftedPlayerIds.includes(card.player_id)) fail(409,'DUPLICATE_PLAYER_IDENTITY','That player is already in your XI.');
  if(slot.card||!playsRole(card,slot)) fail(409,'SLOT_INCOMPATIBLE','That slot is unavailable for this card.');
  slot.card=card;slot.pickOrder=s.draftedPlayerIds.length+1;
  s.draftedPlayerIds.push(card.player_id);
  s.telemetry=telemetry(archive,s.slots,s);
  const complete=s.draftedPlayerIds.length===11;
  if(s.mode==='free') s.manualSquadId=s.currentDraw.squad.squad_id;
  s.currentDraw=null;
  s.status=complete?'ready_to_simulate':'pre_roll';
}
function swap(archive,s,body) {
  const from=s.slots[int(body.fromSlotIndex,'source slot',0,10)],to=s.slots[int(body.toSlotIndex,'target slot',0,10)];
  if(from===to) return false;
  if(!canMovePlayer(from,to))
    fail(409,'SLOT_INCOMPATIBLE','Each player involved must be able to play their destination role.');
  [from.card,to.card]=[to.card,from.card];[from.pickOrder,to.pickOrder]=[to.pickOrder,from.pickOrder];
  s.telemetry=telemetry(archive,s.slots,s);
  if(s.currentDraw) Object.assign(s.currentDraw,eligibility(archive,s,s.currentDraw.cards));
}

function freeLineupPlan(archive,draft) {
  const open=draft.slots.filter(slot=>!slot.card);
  const drafted=new Set(draft.draftedPlayerIds);
  const players=new Map();
  for(const squad of draft.freeSquads) {
    for(const card of archive.roster(squad)) {
      if(drafted.has(card.player_id)) continue;
      const player=players.get(card.player_id)??{player_id:card.player_id,positions:[]};
      // Different archive editions of the same player can cover different roles.
      player.positions.push(...open.filter(slot=>playsRole(card,slot)).map(slot=>slot.role));
      players.set(card.player_id,player);
    }
  }
  const assigned=assignRoles(open,[...players.values()]);
  return open.map((slot,index)=>({slot,player:assigned[index]}));
}

function refreshChemistry(archive,s) {
  const outdated=s.telemetry.chemistryVersion!==chemistryVersion||s.telemetry.chemistryDataVersion!==chemistryDataVersion;
  if(!outdated&&s.telemetry.chemistryBreakdown) return;
  s.telemetry=telemetry(archive,s.slots,s);
  if(outdated&&s.currentDraw) Object.assign(s.currentDraw,eligibility(archive,s,s.currentDraw.cards));
}

function viewerMatch(m,id,neighbors) {
  if(!m) return null;
  const home=m.homeId===id;
  return {matchId:m.matchId,stageId:m.stageId,stageLabel:m.stageLabel,matchdayLabel:m.roundLabel,
    opponentTeamName:home?m.awayTeamName:m.homeTeamName,opponentTeamCode:home?m.awayTeamCode:m.homeTeamCode,
    opponentCountryCode:home?m.awayCountryCode:m.homeCountryCode,opponentEdition:home?m.awayEdition:m.homeEdition,
    opponentOvr:(home?m.metrics.away:m.metrics.home).ovr,isHome:home,userGoals:home?m.homeGoals:m.awayGoals,
    opponentGoals:home?m.awayGoals:m.homeGoals,outcome:m.homeGoals===m.awayGoals?'D':(m.homeGoals>m.awayGoals)===home?'W':'L',
    wentToExtraTime:m.duration===120,events:m.events,neighborMatches:neighbors.filter(n=>n.matchId!==m.matchId),
    ...(m.penalties?{penalties:{userScore:home?m.penalties.home:m.penalties.away,opponentScore:home?m.penalties.away:m.penalties.home}}:{}),
    ...(m.aggregate?{aggregateScore:{userAggregate:home?m.aggregate.home:m.aggregate.away,opponentAggregate:home?m.aggregate.away:m.aggregate.home,leg:m.aggregate.leg}}:{})};
}
function playbackFixtures(t,matches) {
  const humans=new Set(t.members.map(member=>member.sessionId));
  const fixtures=matches.filter(match=>humans.has(match.homeId)||humans.has(match.awayId));
  return fixtures.length?fixtures:matches.slice(0,1);
}
function viewerPlayback(fixtures,id) {
  const own=fixtures.find(match=>match.homeId===id||match.awayId===id);
  return own?[own,...fixtures.filter(match=>match!==own)]:fixtures;
}

function tacticChoice(t,s,round) {
  return t.tacticChanges?.[s.sessionId]?.findLast(choice=>choice.round<=round)??s;
}
function tacticalParticipants(t) {
  const fixtures=t.engine.rounds[t.preparing.round].matches;
  return t.members.filter(member=>!member.departed&&fixtures.some(match=>match.homeId===member.sessionId||match.awayId===member.sessionId));
}
function preMatchView(t,s) {
  if(!t.preparing) return undefined;
  const {round,revision,choices}=t.preparing;
  const id=s.sessionId, match=t.engine.rounds[round].matches.find(m=>m.homeId===id||m.awayId===id);
  const current=choices[id]??tacticChoice(t,s,round);
  const participants=tacticalParticipants(t);
  return { revision, roundLabel:t.engine.rounds[round].label, ready:Boolean(choices[id]),
    readyCount:participants.filter(member=>choices[member.sessionId]).length, totalCount:participants.length,
    style:current.style,playstyle:current.playstyle,
    opponent:match&&(match.homeId===id
      ? {name:match.awayTeamName,teamCode:match.awayTeamCode,countryCode:match.awayCountryCode}
      : {name:match.homeTeamName,teamCode:match.homeTeamCode,countryCode:match.homeCountryCode}) };
}

function snapshot(t,s,owner) {
  const id=s.sessionId, {engine,cursor}=t;
  const day=engine.rounds[cursor];
  const done=!day;
  const matches=day?.matches??[];
  const m=matches.find(f=>f.homeId===id||f.awayId===id);
  const ordered=viewerPlayback(playbackFixtures(t,matches),id);
  const playbackIndex=t.playbackIndex??0;
  const visible=playedBy(engine,id,cursor);
  const finalTable=(day?.table??engine.table).map(r=>({...r,isUserTeam:r.squadId===id}));
  const row=finalTable.find(r=>r.isUserTeam);
  const champion=engine.teams.find(t=>t.id===engine.championId);
  const record=recordFor(visible,id,engine.season?.pointsForWin,engine.season?.bonusRule), ownMatches=visible.length;
  const qualified=engine.rounds.slice(cursor+1).some(r=>r.matches.some(m=>m.homeId===id||m.awayId===id));
  const matchesTogether=engine.season?.managerMatchesTogether?.[id]??engine.season?.matchesTogether;
  const knockoutOnly=s.aiOpponentRange&&engine.start!=='full';
  const perfect=engine.season?matchesTogether-(s.seasonCarry?.matchesTogether??0):
    knockoutOnly?engine.rounds.filter(round=>round.matches[0]?.stageId!=='THIRD'&&
      (round.matches[0]?.stageId!=='KO_PO'||round.matches.some(match=>match.homeId===id||match.awayId===id))).length:
      s.competition==='ucl'?(row&&row.rank>8?17:15):COMPETITIONS_META[s.competition].perfectScore;
  const phase=day?.phase??'completed';
  const season=engine.season&&{id:engine.season.id,name:engine.season.name,editionYear:engine.season.editionYear,
    edition:engine.season.edition,matchesTogether};
  return {sessionId:id,competition:s.competition,phase,phaseTitle:day?.label??(season?'Season Complete':'Tournament Complete'),
    season,engineVersion:engine.engineVersion??1,simulationPreset:engine.preset,
    currentMatchIndex:ownMatches,totalPlannedMatches:done?ownMatches:perfect,
    record,perfectTargetWins:perfect,isPerfectAlive:record.draws===0&&record.losses===0&&(!done||champion.id===id),
    preMatch:preMatchView(t,s),activeMindset:tacticChoice(t,s,cursor).style,
    eliminationNote:done&&champion.id!==id?'Campaign ended':undefined,
    standingsTitle:season?season.name+' Table':s.competition==='ucl'?'League Table':row?.group?`Group ${row.group}`:'Group Tables',
    standingsRows:isNationalCup(s.competition)?finalTable.filter(r=>r.group===row?.group):finalTable,
    fullStandingsRows:finalTable,knockoutBracket:engine.ties.filter(x=>x.firstIndex<=cursor).map(tie=>{
      const result=tie.doneIndex<=cursor;
      return {...tie,scoreDisplay:result?tie.scoreDisplay:'—',winnerSide:result?tie.winnerSide:undefined,
        isUserTie:tie.homeId===id||tie.awayId===id,status:result?'completed':'upcoming'};
    }),currentMatch:viewerMatch(m,id,matches),
    stageTransitionSummary:phase==='stage_transition'?{finishedStageTitle:day.label,nextStageTitle:engine.rounds[cursor+1].label,
      qualified,seedRankLabel:row?`Position ${row.rank}`:'—'}:undefined,
    campaignSteps:engine.rounds.map((r,i)=>{
      const own=i<=cursor?r.matches.find(m=>m.homeId===id||m.awayId===id):null;
      return {index:i,phase:r.phase==='league_phase'?'league':r.matches[0]?.stageId==='FINAL'?'final':'knockout',
        label:r.label,status:i===cursor?'current':own?({W:'won',D:'drawn',L:'lost'})[viewerMatch(own,id,[]).outcome]:'pending'};
    }),
    revision:t.revision,startedAt:t.startedAt,serverTime:Date.now(),canControl:owner===t.host,
    personalPlayback:t.personalPlayback||undefined,
    playbackResetRevision:t.playbackResetRevision,
    roundMatches:matches,playbackIndex,playbackCount:ordered.length,playbackMatchId:ordered[playbackIndex]?.matchId,
    finishedPlaybackMatchIds:ordered.slice(0,playbackIndex).map(match=>match.matchId),
    skippedMatchIds:t.skippedMatchIds??[],championName:done?champion.name:undefined};
}

function leagueFinish(engine,sessionId) {
  if(!engine?.season) return {};
  return {leagueName:engine.season.name,finalLeaguePosition:engine.table.find(row=>row.squadId===sessionId)?.rank};
}

function sticker(archive,t,s) {
  const matches=playedBy(t.engine,s.sessionId,t.engine.rounds.length);
  const record=recordFor(matches,s.sessionId,t.engine.season?.pointsForWin,t.engine.season?.bonusRule);
  const tally=new Map();
  for(const m of matches) for(const e of m.events) {
    if(!e.cardId||!['goal','penalty_goal'].includes(e.type)||(m.homeId===s.sessionId)!==(e.side==='home')) continue;
    const goal=tally.get(e.cardId)??{playerName:e.playerName,goals:0,assists:0};
    goal.goals++;tally.set(e.cardId,goal);
    if(e.assistCardId) {
      const credit=tally.get(e.assistCardId)??{playerName:e.assistPlayerName,goals:0,assists:0};
      credit.assists++;tally.set(e.assistCardId,credit);
    }
  }
  const scored=[...tally.values()].filter(x=>x.goals).sort((a,b)=>b.goals-a.goals||a.playerName.localeCompare(b.playerName));
  const isChampion=t.engine.championId===s.sessionId;
  const featured=s.featuredSquad;
  const dailyBonusAchieved=s.dailyChallengeId ? s.competition==='ucl'
    ? t.engine.table.some(row=>row.squadId===s.sessionId&&row.rank<=8)
    : t.engine.ties.some(tie=>tie.roundCode!=='THIRD'&&(tie.winnerSide==='home'?tie.homeId:tie.awayId)===s.sessionId)
    : undefined;
  return {stickerId:s.sessionId,seedNumber:s.seedNumber,competition:s.competition,leagueId:s.season?.id,season:s.season?.edition,stickerNumber:archive.teams.findIndex(x=>x.team_id===featured.team_id)+1,
    dailyBonusAchieved,
    totalStickersInAlbum:archive.teams.length,featuredTeamName:featured.team_name,featuredTeamCode:featured.team_code,
    featuredCountryCode:featured.country_code,featuredEdition:featured.edition,...record,isChampion,
    ...leagueFinish(t.engine,s.sessionId),finishLabel:t.engine.season?undefined:cupFinish(t.engine,s.sessionId),
    isPerfectRun:isChampion&&record.losses===0&&record.draws===0,
    outcomeHeadline:isChampion?(t.engine.season?'League Champions':'Champions'):
      t.engine.season?'Season Complete':cupFinish(t.engine,s.sessionId),
    overallRating:s.telemetry.overallRating,chemistryScore:s.telemetry.chemistryScore,createdAt:t.completedAt,
    goldenBootLeader:scored[0]??{playerName:'—',goals:0},goldenBootRunnersUp:scored.slice(1,4),
    lineup:s.slots.filter(slot=>slot.card).map(slot=>({slotIndex:slot.slotIndex,role:slot.role,card:slot.card,
      tournamentGoals:tally.get(slot.card.card_id)?.goals??0,tournamentAssists:tally.get(slot.card.card_id)?.assists??0,
      matchRatingAvg:Math.round(Math.min(10,Math.max(3,6+(slot.card.ovr-75)*.024+
        ((tally.get(slot.card.card_id)?.goals??0)*.8+(tally.get(slot.card.card_id)?.assists??0)*.45)/
        Math.max(1,matches.length)+(record.wins-record.losses)/Math.max(1,matches.length)*.3))*10)/10,
      isGoldenHighlight:slot.card.legend}))};
}

export function createGameRoutes({statePath, clock, limit, recapOptions, communityOptions, leagueDefinitions}) {
  const archives=Object.fromEntries(Object.keys(COMPETITIONS_META).map(code=>[code,new Archive(code)]));
  const leagues=loadLeagues(archives.ucl,leagueDefinitions);
  prepareHistories([...new Set([...Object.values(archives),...Array.from(leagues.values(),league=>league.archive)])]);
  function requireLeague(id,editionYear) {
    const league=leagues.get(id);
    if(!league) fail(400,errors.state,'This league catalog is unavailable.');
    const selected=selectLeagueEdition(league,editionYear);
    if(!selected) fail(400,errors.state,'Choose an available league season.');
    return selected;
  }
  const draftLeague=s=>s.season?requireLeague(s.season.id,s.season.editionYear):null;
  const draftArchive=s=>draftLeague(s)?.archive??archives[s.competition];
  function requestedLeague(body,competition) {
    const year=body.leagueEditionYear===undefined?undefined:int(body.leagueEditionYear,'season',1800,2200);
    if(body.leagueId===undefined) {
      check(year===undefined,'Choose a league for this season.');
      return null;
    }
    check(competition==='ucl','League drafts use the club competition.');
    return requireLeague(str(body.leagueId,'league ID',32,{required:true}),year);
  }
  const leagueSetup=league=>league?{season:publicLeague(league),engineCompetition:league.competition}:{};
  const capacityForRoom=room=>Math.min(roomCapacity(room.start,room.competition),room.season?.teamCount??Infinity);
  const store=new Store(statePath,clock);
  const recaps=createCupRecaps(store.db,recapOptions);
  const community=createCommunity(store.db,{clock,limit,...communityOptions});
  const battle=createBattle({store,community,archives,leagues,clock});
  const hashRoomPassword=roomPasswordHasher();
  const comp=value=>one(value,Object.keys(archives),'competition');
  const archive=value=>archives[comp(value)];
  const catalog=value=>(Object.hasOwn(archives,value)?archives[value]:null)??leagues.get(value)?.archive;
  const communityLookup={catalog,card:id=>catalog(id.split('/')[0])?.findCard(id),
    squad:id=>catalog(id.split('/')[0])?.byId.get(id)};
  const date=()=>now().slice(0,10);
  const daily=(code,day)=>({challengeId:`daily-${code}-${day}`,competition:code,dateUtc:day,
    title:code==='ucl'?'European Royalty':code==='worldcup'?'Global XI':COMPETITIONS_META[code].shortName+' Daily XI',subtitle:'Today’s shared draft sequence.',
    bonusMission:code==='ucl'?'Finish the league phase in the top eight':'Win a knockout tie',
    closesAtUtc:day+'T23:59:59Z',seed:`fca-daily-${code}-${day}`,formation:'4-3-3',style:'balanced',difficulty:'classic'});
  const dailyDate=()=>new Date(clock()).toISOString().slice(0,10);
  const completedDaily=store.db.prepare(`
    SELECT s.id sessionId,json_extract(k.data,'$.dailyBonusAchieved') bonusAchieved FROM sessions s
    JOIN stickers k ON k.session=s.id
    WHERE json_extract(s.data,'$.status')='completed' AND json_extract(s.data,'$.dailyChallengeId')=?
      AND (s.owner=? OR json_extract(s.data,'$.accountUserId')=?)
    ORDER BY bonusAchieved DESC,json_extract(k.data,'$.createdAt') DESC,s.id LIMIT 1
  `);
  const dailyCount=store.db.prepare(`
    SELECT count(DISTINCT coalesce(json_extract(s.data,'$.accountUserId'),s.owner)) n FROM sessions s
    JOIN stickers k ON k.session=s.id
    WHERE json_extract(s.data,'$.status')='completed' AND json_extract(s.data,'$.dailyChallengeId')=?
  `);
  function showcaseLineup(a,team) {
    const formation='4-3-3';
    const cards=team?a.roster(team):[];
    const byId=new Map(cards.map(card=>[card.player_id,card]));
    // Brazil's starters against Italy in the 1970 final, ordered by showcase position.
    const starters=team?.squad_id==='worldcup/1970/wc:T-09'
      ? ['39749','27277','02965','59934','25829','14923','04354','38906','85778','53202','77430']
          .map(id=>byId.get('wc:P-'+id)) : [];
    const slots=starters.length===11&&starters.every(Boolean)
      ? FORMATIONS[formation].slots.map((slot,index)=>({...slot,card:starters[index]}))
      : buildShowcaseLineup(cards,formation);
    return {formation,squadId:team?.squad_id,teamLabel:team?`${team.team_name} · ${team.edition}`:'Historical XI',
      cards:slots??[]};
  }
  const showcase=Object.fromEntries(Object.entries(archives).map(([key,a])=>{
    const iconic={ucl:'RMA',worldcup:'BRA',euro:'ESP',copa:'ARG'}[key];
    const isShowcase=s=>s.team_code===iconic&&completed(s)&&a.compatibility(s).includes('4-3-3');
    const referenceTeam=key==='worldcup'&&a.squads.find(s=>s.edition_year===1970&&isShowcase(s));
    const team=referenceTeam||a.squads.find(isShowcase);
    return [key,showcaseLineup(a,team)];
  }));
  const archiveLeague=leagues.get('archive').archive;
  const arsenal=archiveLeague.squads.find(s=>s.team_code==='ARS'&&s.edition_year===2004&&
    archiveLeague.compatibility(s).includes('4-3-3'));
  showcase.leagues=arsenal?showcaseLineup(archiveLeague,arsenal):showcase.ucl;
  function roomView(room,owner) {
    let draftRevision;
    const members=room.members.map((m,index)=>{
      const draft=store.memberDraft(m.sessionId);
      if(m.owner===owner) draftRevision=draft.revision;
      return {memberId:m.sessionId,teamName:draft.teamName||`Manager ${index+1}`,ready:needsReady(room)?!!m.ready:draft.filled===11,
        filledCount:draft.filled,draftRevision:draft.revision,host:m.owner===room.host,
        squadsSelected:room.mode==='free'?draft.shortlistSize>0:undefined};
    });
    const own=room.members.find(m=>m.owner===owner);
    return {roomCode:room.roomCode,roomName:room.roomName,shareUrl:'/?room='+room.roomCode,
      competition:room.competition,formation:room.formation,style:room.style,difficulty:room.difficulty,start:room.start,mode:room.mode??'standard',
      simulationPreset:room.simulationPreset??'realistic',editableTactics:room.editableTactics??false,
      aiLegTactics:room.aiLegTactics,aiTacticsSource:room.aiTacticsSource,draftRange:room.draftRange,aiOpponentRange:room.aiOpponentRange,
      season:room.season,capacity:capacityForRoom(room),members,host:owner===room.host,status:room.status,sessionId:own?.sessionId,
      simulationRevision:(!room.editableTactics&&own&&store.playbackView(own.sessionId)?.revision)||room.simulationRevision,
      draftRevision,pickSeconds:room.pickSeconds,roomRevision:room.roomRevision??0,
      turnSessionId:room.turnSessionId,turnDeadline:room.turnDeadline,serverTime:clock(),lastPick:room.lastPick};
  }
  function requireRoom(code,owner) {
    const room=store.room(code);
    if(!room||!room.members.some(m=>m.owner===owner)) fail(404,'ROOM_NOT_FOUND','Room membership was not found.');
    return room;
  }
  function viewerTournament(t,draft) {
    if(!t.personalPlayback&&(t.editableTactics||(!draft.friendRoomCode&&!draft.completedTournamentId))) return t;
    const view=store.playbackView(draft.sessionId);
    if(!view&&!t.personalPlayback&&(t.completedAt||!draft.friendRoomCode)) return t;
    return {...t,...view,personalPlayback:true};
  }
  function roomLineup(room,memberId) {
    const member=room.members.find(item=>item.sessionId===memberId);
    if(!member) fail(404,errors.notFound,'That manager is no longer in this room.');
    const draft=store.session(member.sessionId,member.owner);
    if(!draft.locked&&draft.status!=='completed') refreshChemistry(draftArchive(draft),draft);
    const ratingsHidden=draftRatingsHidden(draft);
    const slots=draft.slots.map(({slotIndex,card})=>{
      if(!card) return {slotIndex,card:null};
      const {card_id,player_name,team_code,edition,shirt_numbers,ovr,legend}=card;
      return {slotIndex,card:{card_id,player_name,team_code,edition,shirt_numbers,...(ratingsHidden?{}:{ovr,legend})}};
    });
    return {formation:draft.formation,competition:draft.competition,ratingsHidden,slots,activeEdges:draft.telemetry.activeEdges};
  }
  function checkRoomSeat(room) {
    if(room.status!=='lobby') fail(409,errors.state,'This tournament has already started.');
    if(room.members.length>=capacityForRoom(room)) fail(409,'ROOM_FULL','This room is full.');
  }
  function addRoomSeat(room,owner,input,accountUserId) {
    checkRoomSeat(room);
    const teamName=needsReady(room)?'':str(input.teamName,'team name',40)||`Manager ${room.members.length+1}`;
    if(teamName&&room.members.some(m=>normalize(store.memberDraft(m.sessionId).teamName)===normalize(teamName)))
      fail(409,'TEAM_NAME_TAKEN','This team name is already in use.');
    const league=draftLeague(room);
    const s=session(league?.archive??archives[room.competition],{...room,mode:room.mode==='free'?'free':'friends'},{...leagueSetup(league),teamName,
      seed:sha(room.seed+'|'+owner),friendRoomCode:room.roomCode,accountUserId});
    store.save(s,owner);
    room.members.push({owner,sessionId:s.sessionId});
    store.saveRoom(room);
    return roomView(room,owner);
  }
  async function createRoom(body,owner,ip,accountUserId) {
    limit('room-create:'+ip,12,60_000);
    const competition=comp(body.competition), start=body.start??'full';
    const league=requestedLeague(body,competition);
    check(validStart(competition,start),'Invalid starting round.');
    check(!league||start==='full','A league room starts on the first matchday.');
    check(league?.draftAvailable!==false,'Choose a league season with enough player records for a draft.');
    const mode=one(body.mode??'standard',['standard','free'],'room mode');
    const requestedTime=body.pickSeconds??(mode==='free'?undefined:30);
    const pickSeconds=requestedTime===undefined?undefined:one(requestedTime,PICK_SECONDS,'time per pick');
    const roomName=str(body.roomName,'room name',60,{required:true});
    const settings=setup({difficulty:body.difficulty});
    const simulationPreset=one(body.simulationPreset??'realistic',PRESET_NAMES,'simulation preset');
    const tactics=campaignTactics(body);
    const draftRange=validateDraftRange(archives[competition],body.draftRange,!league);
    const aiOpponentRange=validateEditionRange(league?.archive??archives[competition],body.aiOpponentRange,'AI opponent');
    validateLeagueTactics(league,tactics,aiOpponentRange);
    const secret=password(body.password);
    const salt=randomBytes(16).toString('hex');
    const passwordHash=secret?(await hashRoomPassword(secret,salt)).toString('hex'):null;
    return store.transaction(()=>{
      let roomCode;
      do {roomCode=Array.from({length:7},()=> 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('');}
      while(store.room(roomCode)||store.tournament(roomCode));
      return addRoomSeat({roomCode,roomName,competition,start,mode,pickSeconds,...settings,...leagueSetup(league),simulationPreset,...tactics,draftRange,aiOpponentRange,
        seed:randomBytes(9).toString('hex'),host:owner,status:'lobby',members:[],salt,passwordHash},owner,body,accountUserId);
    });
  }
  async function joinRoom(code,owner,body,ip,accountUserId) {
    limit('join:'+ip,45,60_000);
    const lobby=store.room(code);
    if(!lobby) fail(404,'ROOM_NOT_FOUND','No room matches that code.');
    if(lobby.members.some(member=>member.owner===owner)) return roomView(lobby,owner);
    if(lobby.passwordHash) {
      limit('password:'+ip+':'+code,16,60_000);
      const candidate=password(body.password);
      if(!candidate) fail(403,'ROOM_PASSWORD','Enter the room password.');
      const actual=await hashRoomPassword(candidate,lobby.salt);
      if(!timingSafeEqual(actual,Buffer.from(lobby.passwordHash,'hex')))
        fail(403,'ROOM_PASSWORD','Incorrect room password.');
    }
    return store.transaction(()=>{
      const room=store.room(code);
      if(!room||room.salt!==lobby.salt||room.passwordHash!==lobby.passwordHash)
        fail(404,'ROOM_NOT_FOUND','No room matches that code.');
      if(room.members.some(member=>member.owner===owner)) return roomView(room,owner);
      return addRoomSeat(room,owner,body,accountUserId);
    });
  }
  function setTurn(room,after=-1) {
    const count=room.members.length;
    for(let offset=1;offset<=count;offset++) {
      const member=room.members[(after+offset)%count];
      if(store.memberDraft(member.sessionId).filled===11) continue;
      room.status='drafting';
      room.turnSessionId=member.sessionId;
      if(room.pickSeconds) room.turnDeadline=clock()+room.pickSeconds*1000;
      else delete room.turnDeadline;
      store.saveRoom(room);
      return;
    }
    room.status='draft_complete';
    delete room.turnSessionId;
    delete room.turnDeadline;
    store.saveRoom(room);
  }
  function updateIndependentRoomProgress(room) {
    room.status=room.members.every(member=>store.memberDraft(member.sessionId).filled===11)?'draft_complete':'drafting';
    store.saveRoom(room);
  }
  function startShortlistedTurns(room) {
    if(room.members.every(member=>store.memberDraft(member.sessionId).shortlistSize>0)) setTurn(room);
    else store.saveRoom(room);
  }
  function commitRoomPick(room,s,owner,isAuto) {
    const selected=s.slots.find(slot=>slot.pickOrder===s.draftedPlayerIds.length);
    room.lastPick={sessionId:s.sessionId,playerName:selected.card.player_name,role:selected.role,isAuto};
    s.draftRevision++;
    store.save(s,owner);
    if(usesTurns(room)) setTurn(room,room.members.findIndex(m=>m.sessionId===s.sessionId));
    else updateIndependentRoomProgress(room);
  }
  function autoPickFree(archive,draft) {
    const slotsByPlayer=new Map(freeLineupPlan(archive,draft).filter(({player})=>player)
      .map(({slot,player})=>[player.player_id,slot]));
    const eligible=cards=>cards.find(card=>{
      const slot=slotsByPlayer.get(card.player_id);
      return slot&&playsRole(card,slot);
    });
    let candidate=draft.currentDraw&&eligible(draft.currentDraw.cards);
    if(!candidate) {
      const squad=draft.freeSquads.find(item=>eligible(archive.roster(item)));
      check(squad,'No eligible player in the shortlist.');
      roll(archive,draft,{rerollKind:'initial',manualSquadId:squad.squad_id});
      candidate=eligible(draft.currentDraw.cards);
    }
    pick(archive,draft,{cardId:candidate.card_id,slotIndex:slotsByPlayer.get(candidate.player_id).slotIndex});
  }
  function expireTurn(code) {
    const observed=store.room(code);
    if(observed?.status!=='drafting'||!observed.turnDeadline||observed.turnDeadline>clock()) return;
    store.transaction(()=>{
      const room=store.room(code);
      if(room?.status!=='drafting'||!room.turnDeadline||room.turnDeadline>clock()) return;
      const member=room.members.find(m=>m.sessionId===room.turnSessionId);
      const draft=store.session(member.sessionId,member.owner), a=draftArchive(draft);
      if(room.mode==='free') autoPickFree(a,draft);
      else {
        if(!draft.currentDraw) roll(a,draft,{rerollKind:'initial'});
        const candidate=draft.currentDraw.cards.find(c=>draft.currentDraw.eligibleSlotIndicesByCard[c.card_id]?.length);
        const slotIndex=draft.currentDraw.eligibleSlotIndicesByCard[candidate.card_id][0];
        pick(a,draft,{cardId:candidate.card_id,slotIndex});
      }
      commitRoomPick(room,draft,member.owner,true);
    });
  }
  function updateReady(room,owner,body) {
    if(room.status!=='lobby'||!needsReady(room)) fail(409,'ROOM_LOCKED','The room setup is locked.');
    const member=room.members.find(m=>m.owner===owner);
    const s=store.session(member.sessionId,owner);
    draftable(s,body.revision);
    if(typeof body.ready!=='boolean') fail(400,errors.invalid,'Choose whether you are ready.');
    if(body.ready) {
      check(!member.ready,'Your setup is already locked. Choose Edit setup to make changes.');
      const teamName=str(body.teamName,'team name',40,{required:true});
      check(normalize(teamName),'Use at least one letter or number in your team name.');
      if(room.members.some(m=>m.owner!==owner&&normalize(store.memberDraft(m.sessionId).teamName)===normalize(teamName)))
        fail(409,'TEAM_NAME_TAKEN','This team name is already in use.');
      check(body.formation&&body.style&&body.playstyle,'Select a formation, mindset, and playstyle.');
      updateSetup(draftArchive(s),s,{...body,teamName,difficulty:room.difficulty});
    }
    member.ready=body.ready;
    s.draftRevision++;
    store.save(s,owner);
    store.saveRoom(room);
    return {room:roomView(room,owner),draft:draftResponse(store.session(s.sessionId,owner))};
  }
  function chooseRoomSquads(room,owner,body) {
    if(room.mode!=='free'||room.status!=='drafting') fail(409,'ROOM_LOCKED','Start the Free Mode draft first.');
    const member=room.members.find(m=>m.owner===owner);
    const draft=store.session(member.sessionId,owner);
    draftable(draft,body.revision);
    if(draft.freeSquads?.length) fail(409,'ROOM_LOCKED','Your squad shortlist is already set.');
    const archive=draftArchive(draft);
    draft.freeSquads=freeShortlist(archive,body.freeSquadIds,draft);
    if(usesTurns(room)) check(freeLineupPlan(archive,draft).every(({player})=>player),
      'Choose squads that can fill every position in your formation.');
    draft.setupLocked=true;
    draft.draftRevision++;
    store.save(draft,owner);
    if(usesTurns(room)) startShortlistedTurns(room);
    else store.saveRoom(room);
    return {room:roomView(room,owner),draft:draftResponse(draft)};
  }
  function restartRoomDraft(room,owner,accountUserId) {
    const index=room.members.findIndex(member=>member.owner===owner);
    const old=store.session(room.members[index].sessionId,owner);
    if(old.status!=='ready_to_simulate'||old.draftedPlayerIds.length!==11||
        !(['drafting','draft_complete'].includes(room.status)||(room.status==='lobby'&&!needsReady(room))))
      fail(409,'ROOM_LOCKED','Finish your XI before restarting your draft.');
    const fresh=session(draftArchive(old),{...old,seed:undefined,difficulty:room.difficulty,manualSquadId:undefined,
      freeSquadIds:old.freeSquads?.map(squad=>squad.squad_id)},{
      ...leagueSetup(draftLeague(old)),sessionId:old.sessionId,friendRoomCode:room.roomCode,
      draftRevision:old.draftRevision+1,setupLocked:true,accountUserId,
    });
    store.removeDraft(old.sessionId);
    store.save(fresh,owner);
    if(room.lastPick?.sessionId===old.sessionId) delete room.lastPick;
    if(!usesTurns(room)&&room.mode==='free') updateIndependentRoomProgress(room);
    else if(usesTurns(room)&&room.status==='draft_complete') setTurn(room,index-1);
    else store.saveRoom(room);
    return {room:roomView(room,owner),draft:draftResponse(fresh)};
  }
  function exitRoom(room,owner,dissolve) {
    if(dissolve&&room.host!==owner) fail(403,'HOST_ONLY','Only the host can dissolve the room.');
    const index=room.members.findIndex(member=>member.owner===owner);
    const departing=dissolve?room.members:room.members.slice(index,index+1);
    const tournament=store.tournament(room.roomCode);
    for(const member of departing) {
      if(!dissolve&&tournament?.editableTactics&&!tournament.completedAt&&room.members.length>1) {
        tournament.departedDrafts??={};
        tournament.departedDrafts[member.sessionId]=store.session(member.sessionId,member.owner);
      }
      const draft=tournament&&store.session(member.sessionId,member.owner);
      if(draft?.status==='completed') {
        delete draft.friendRoomCode;
        draft.completedTournamentId=tournament.id;
        store.save(draft,member.owner);
      } else store.removeDraft(member.sessionId);
    }
    if(dissolve||room.members.length===1) {
      store.db.prepare('DELETE FROM rooms WHERE code=?').run(room.roomCode);
      if(tournament&&!tournament.completedAt) {
        const savedResult=tournament.members.some(member=>store.playbackView(member.sessionId)?.cursor===tournament.engine.rounds.length);
        if(savedResult) finishPersonalRoom(tournament);
        else store.removeTournament(room.roomCode);
      }
    } else {
      const [member]=room.members.splice(index,1);
      if(room.host===owner) room.host=room.members[0].owner;
      if(room.lastPick?.sessionId===member.sessionId) delete room.lastPick;
      if(tournament&&!tournament.completedAt) {
        tournament.host=room.host;
        tournament.members.find(entrant=>entrant.sessionId===member.sessionId).departed=true;
        if(!tournament.editableTactics&&everyoneFinished(tournament)) finishPersonalRoom(tournament,room);
        else {
          room.simulationRevision=++tournament.revision;
          store.saveTournament(tournament);
        }
      }
      if(room.status==='drafting'&&room.turnSessionId===member.sessionId) setTurn(room,index-1);
      else if(room.status==='drafting'&&room.mode==='free'&&!room.turnSessionId) {
        if(usesTurns(room)) startShortlistedTurns(room);
        else updateIndependentRoomProgress(room);
      }
      else store.saveRoom(room);
    }
    return {left:true};
  }
  function buildCampaign(s,members,seed,start,tacticChanges,engineVersion=tacticsEngineVersion) {
    const a=draftArchive(s);
    const humans=members.map(member=>{
      const draft=member.archiveDraft??store.session(member.sessionId,member.owner);
      return draft.historicalClub
        ? {...managedHistoricalClubTeam(a,draft,engineConfig(draft.engineCompetition,draft.simulationPreset,
          undefined,draft.season?.editionYear,engineVersion)),id:draft.sessionId}
        : makeTeam(a,{id:draft.sessionId,name:draft.teamName,code:draft.featuredSquad.team_code,
          country:draft.featuredSquad.country_code,edition:'Draft XI',formation:draft.formation,clubId:draft.featuredSquad.team_id},
        draft.slots,draft.style,draft.playstyle);
    });
    const planAt=tacticChanges?((id,round)=>{
      const choice=tacticChanges[id]?.findLast(item=>item.round<=round);
      return choice&&engineTactics(choice.style,choice.playstyle);
    }):undefined;
    const currentPolicy=engineVersion>=historicalCampaignTacticsVersion;
    const aiLegTactics=s.aiLegTactics??(currentPolicy&&!s.editableTactics?'locked':undefined);
    const aiTacticsSource=currentPolicy?s.aiTacticsSource:undefined;
    return s.season
      ? createLeague(draftLeague(s),humans,seed,s.simulationPreset,s.seasonCarry,planAt,engineVersion,s.aiOpponentRange,aiLegTactics,aiTacticsSource)
      : createTournament(a,humans,start,seed,s.simulationPreset,planAt,engineVersion,aiLegTactics,s.aiOpponentRange,aiTacticsSource);
  }
  function kickoff(s,owner,revision,ip) {
    const room=s.friendRoomCode?requireRoom(s.friendRoomCode,owner):null;
    if(room&&room.host!==owner) fail(403,'HOST_ONLY','The host starts the tournament.');
    const existing=store.tournament(s.friendRoomCode??s.sessionId);
    if(existing) return snapshot(viewerTournament(existing,s),s,owner);
    draftable(s,revision);
    if(room&&needsReady(room)&&room.status!=='draft_complete')
      fail(409,'SESSION_INCOMPLETE','Every manager must finish their XI before kickoff.');
    limit('kickoff:'+owner,10,60_000);
    limit('kickoff-ip:'+ip,24,60_000);
    const members=room?.members??[{owner,sessionId:s.sessionId}];
    const drafts=members.map(m=>store.session(m.sessionId,m.owner));
    if(drafts.some(x=>!x.historicalClub&&x.telemetry.filledCount!==11)) fail(409,'SESSION_INCOMPLETE','Every joined manager must finish their XI before kickoff.');
    const a=draftArchive(s);
    for(const draft of drafts) refreshChemistry(a,draft);
    const labels=drafts.map(d=>normalize(d.teamName));
    check(new Set(labels).size===labels.length,'Each manager needs a distinct team name.');
    const start=room?.start??'full', id=room?.roomCode??s.sessionId;
    const seed=s.mode==='daily'?s.seed:randomBytes(24).toString('hex');
    const engine=buildCampaign(s,members,seed,start);
    const t={id,host:owner,members,engine,seed,editableTactics:room?.editableTactics??s.editableTactics??false,
      cursor:0,revision:1,startedAt:Date.now()+450};
    if(room&&!t.editableTactics) t.personalPlayback=true;
    for(const [i,d] of drafts.entries()) {
      d.status='simulating';
      d.locked=true;
      d.draftRevision++;
      store.save(d,members[i].owner);
    }
    if(room) {
      room.status='simulating';
      room.simulationRevision=t.revision;
      store.saveRoom(room);
    }
    store.saveTournament(t);
    return snapshot(t,s,owner);
  }
  function saveResult(t,s,owner,completedAt) {
    if(s.status==='completed') return;
    s.status='completed';
    s.draftRevision++;
    store.save(s,owner);
    const result=sticker(leagues.get(s.season?.id)?.archive??archives[s.competition],{...t,completedAt},s);
    store.db.prepare('INSERT OR IGNORE INTO stickers VALUES(?,?,?,?,?)').run(s.sessionId,owner,s.season?.editionYear?s.season.id:s.competition,s.featuredSquad.team_id,JSON.stringify(result));
    community.saveSticker(s.accountUserId,s.season?.id??s.competition,s.featuredSquad.team_id,result);
  }
  function finish(t,room) {
    if(t.completedAt) return;
    t.completedAt=now();
    for(const member of t.members) {
      if(member.departed) continue;
      saveResult(t,store.session(member.sessionId,member.owner),member.owner,t.completedAt);
    }
    if(room) room.status='completed';
    if(!t.engine.season) recaps.record(t);
  }

  function everyoneFinished(t) {
    return t.members.every(member=>member.departed||store.playbackView(member.sessionId)?.cursor===t.engine.rounds.length);
  }

  function finishPersonalRoom(t,room) {
    t.completedAt=now();
    t.cursor=t.engine.rounds.length;
    t.personalPlayback=true;
    if(room) room.status='completed';
    store.saveTournament(t);
    if(!t.engine.season) recaps.record(t);
  }

  function savePersonalPlayback(t,view,s,owner) {
    const {cursor,startedAt,playbackResetRevision}=view;
    view.revision++;
    store.savePlaybackView(s.sessionId,{cursor,startedAt,revision:view.revision,playbackResetRevision,
      playbackIndex:view.playbackIndex??0,skippedMatchIds:view.skippedMatchIds??[]});
    if(cursor===t.engine.rounds.length) {
      saveResult(t,s,owner,now());
      const room=store.room(s.friendRoomCode);
      if(room&&everyoneFinished(t)) {
        finishPersonalRoom(t,room);
        store.saveRoom(room);
      }
    }
    return snapshot(view,s,owner);
  }

  function savePlayback(t,s,owner) {
    t.revision++;
    const room=s.friendRoomCode?store.room(s.friendRoomCode):null;
    if(t.cursor===t.engine.rounds.length) finish(t,room);
    if(room) {room.simulationRevision=t.revision;store.saveRoom(room);}
    store.saveTournament(t);
    return snapshot(t,s,owner);
  }
  function savePreMatchTactics(t,s,owner,body) {
    if(!t.editableTactics||!t.preparing||t.preparing.revision!==body.revision)
      fail(409,'TACTICS_LOCKED','Tactics can only be submitted during the manual pre-match window.');
    if(!tacticalParticipants(t).some(member=>member.sessionId===s.sessionId))
      fail(403,'TACTICS_LOCKED','You can only set tactics for your own upcoming match.');
    const current=tacticChoice(t,s,t.preparing.round);
    const {style,playstyle}=setup({style:body.style,playstyle:body.playstyle},current);
    const saved=t.preparing.choices[s.sessionId];
    if(saved?.style===style&&saved.playstyle===playstyle) return snapshot(t,s,owner);
    t.preparing.choices[s.sessionId]={style,playstyle};
    return savePlayback(t,s,owner);
  }
  function startPreparedMatch(t,s,owner,body) {
    const {round,choices}=t.preparing;
    const participants=tacticalParticipants(t);
    if(body.playbackMode!=='automatic'&&participants.some(member=>member.owner!==owner&&!choices[member.sessionId]))
      fail(409,'MANAGERS_NOT_READY','Wait for the managers in this round to confirm their tactics.');
    const changes=t.tacticChanges??{};
    let edited=false;
    for(const member of participants) {
      const choice=choices[member.sessionId];
      if(!choice) continue;
      const draft=store.session(member.sessionId,member.owner);
      const current=tacticChoice(t,draft,round);
      if(choice.style===current.style&&choice.playstyle===current.playstyle) continue;
      changes[member.sessionId]=[...(changes[member.sessionId]??[]),{round,...choice}];
      edited=true;
    }
    if(edited) {
      const inputs=t.members.map(member=>member.departed?{...member,archiveDraft:t.departedDrafts?.[member.sessionId]}:member);
      if(inputs.some(member=>member.departed&&!member.archiveDraft))
        fail(409,'TACTICS_LOCKED','The original campaign lineup is unavailable.');
      const engine=buildCampaign(s,inputs,t.seed,t.engine.requestedStart??t.engine.start,changes,t.engine.engineVersion??1);
      const earlierMatches=engine=>engine.rounds.slice(0,round).map(day=>day.matches.map(({pitch,...match})=>match));
      if(JSON.stringify(earlierMatches(engine))!==JSON.stringify(earlierMatches(t.engine)))
        fail(409,'TACTICS_LOCKED','The earlier match results could not be preserved.');
      t.engine.rounds.slice(0,round).forEach((day,index)=>{engine.rounds[index].matches=day.matches;});
      t.engine=engine;
      t.tacticChanges=changes;
    }
    t.cursor=round;
    delete t.preparing;
    delete t.playbackIndex;
    delete t.skippedMatchIds;
    t.startedAt=Date.now()+450;
    return savePlayback(t,s,owner);
  }

  function routes(method,path,params,body,owner,ip,{accountUserId,accountStickers}={}) {
    if(method==='GET'&&path==='/health') return {status:'ok'};
    if(method==='GET'&&path==='/bootstrap') {
      const day=dailyDate();
      const counts=accountStickers
        ? [...Map.groupBy(accountStickers,row=>row.comp)].map(([comp,rows])=>({comp,n:new Set(rows.map(row=>row.team)).size}))
        : store.db.prepare('SELECT comp,count(DISTINCT team) n FROM stickers WHERE owner=? GROUP BY comp').all(owner);
      return {competitions:Object.values(archives).map(a=>({...a.overview(counts.find(r=>r.comp===a.code)?.n??0),draftEditions:a.editions})),
        dailyChallenges:Object.fromEntries(Object.keys(archives).map(code=>{
          const {seed,...challenge}=daily(code,day);
          const result=completedDaily.get(challenge.challengeId,owner,accountUserId??null);
          return [code,{...challenge,playedCount:dailyCount.get(challenge.challengeId).n,
            ...(result?{completedSessionId:result.sessionId,
              bonusAchieved:result.bonusAchieved===null?undefined:Boolean(result.bonusAchieved)}:{})}];
        })),
        squadsBuiltToday:store.db.prepare('SELECT count(*) n FROM sessions WHERE created>=? AND json_array_length(data,\'$.draftedPlayerIds\')=11').get(date()).n,
        showcaseLineups:showcase,recentCups:recaps.list(),leagues:Array.from(leagues.values(),publicLeagueCatalog)};
    }
    if(method==='GET'&&path==='/album') {
      const catalogId=params.get('competition');
      const a=catalog(catalogId);
      check(a,'Choose a valid sticker album.');
      const saved=accountStickers??store.db.prepare('SELECT team,data FROM stickers WHERE owner=? AND comp=? ORDER BY rowid DESC').all(owner,catalogId);
      const best=new Map();
      for(const s of saved) {
        const item=accountStickers?s.data:decode(s), current=best.get(s.team);
        if(!current||(!current.isChampion&&item.isChampion)||
          (item.finalLeaguePosition??Infinity)<(current.finalLeaguePosition??Infinity)) best.set(s.team,item);
      }
      const starters=new Map();
      for(const squad of a.squads) {
        if(squad.draft_cards>0&&(!starters.has(squad.team_id)||(!completed(starters.get(squad.team_id))&&completed(squad))))
          starters.set(squad.team_id,squad);
      }
      return {competition:catalogId,collectedCount:best.size,totalCount:a.teams.length,entries:a.teams.map(s=>{
        const b=best.get(s.team_id);
        return {teamId:s.team_id,teamName:s.team_name,teamCode:s.team_code,countryCode:s.country_code,competition:catalogId,
          startingSquadId:starters.get(s.team_id)?.squad_id,
          collected:Boolean(b),...(b?{stickerId:b.stickerId,bestOutcome:b.outcomeHeadline,bestRecord:`${b.wins}-${b.draws}-${b.losses}`,
            latestEdition:b.featuredEdition,latestSeed:numbered({...b,seedNumber:b.seedNumber??store.seedNumber(b.stickerId)}).seed}:{})};
      })};
    }
    if(method==='GET'&&path==='/scorers') {
      const competition=params.get('competition')??'all';
      check(competition==='all'||catalog(competition),'Choose a valid competition.');
      const saved=accountStickers??(competition==='all'
        ? store.db.prepare('SELECT comp,data FROM stickers WHERE owner=?').iterate(owner)
        : store.db.prepare('SELECT comp,data FROM stickers WHERE owner=? AND comp=?').iterate(owner,competition));
      const players=new Map();
      for(const row of saved) for(const line of (accountStickers?row.data:decode(row)).lineup??[]) {
        const {card,tournamentGoals,tournamentAssists}=line;
        if(!card?.player_id) continue;
        const identity=competition==='all'&&card.date_of_birth
          ? normalize(card.player_name)+'|'+card.date_of_birth
          : row.comp+'|'+card.player_id;
        const player=players.get(identity)??{id:identity,playerName:card.player_name,goals:0,assists:0,campaigns:0};
        player.goals+=tournamentGoals??0;
        player.assists+=tournamentAssists??0;
        player.campaigns++;
        players.set(identity,player);
      }
      return {items:[...players.values()].filter(player=>player.goals>0).sort((a,b)=>
        b.goals-a.goals||b.assists-a.assists||a.playerName.localeCompare(b.playerName)||a.id.localeCompare(b.id)).slice(0,100)};
    }
    if(method==='GET'&&path==='/archive/squads') {
      const a=params.has('catalogId')?catalog(params.get('catalogId')):archive(params.get('competition'));
      if(!a) fail(404,'CATALOG_NOT_FOUND','This historical catalog is unavailable.');
      const stage=one(params.get('stage')??'all',['all','main','finals','qualifying'],'stage');
      const search=normalize(str(params.get('search')??'','search',120)).split(' ').filter(Boolean);
      const year=queryInteger(params,'editionYear',null,2200,1800);
      const from=queryInteger(params,'fromEditionYear',null,2200,1800);
      const to=queryInteger(params,'toEditionYear',null,2200,1800);
      const draftRange=from!==null||to!==null?validateDraftRange(a,{from,to},Boolean(archives[a.code])):undefined;
      const page=queryInteger(params,'page',1,10000);
      const pageSize=queryInteger(params,'pageSize',36,300);
      const playable=params.get('playable')==='true';
      const result=a.squads.filter(s=>{
        if((playable&&!s.draft_cards)||!inDraftEditionRange(s.edition_year,draftRange)) return false;
        if((stage!=='all'&&s.stage_reached!==stage)||(year&&s.edition_year!==year)) return false;
        if(!search.length) return true;
        const label=normalize([s.team_name,s.team_code,s.edition].join(' '));
        return search.every(word=>label.includes(word));
      });
      return {items:result.slice((page-1)*pageSize,page*pageSize),total:result.length,page,pageSize,
        availableEditions:a.editions.filter(e=>inDraftEditionRange(e.edition_year,draftRange))};
    }
    if(method==='GET'&&path.startsWith('/archive/squads/')) {
      const id=str(decodeURIComponent(path.slice('/archive/squads/'.length)),'squad ID',200,{required:true});
      const a=catalog(id.split('/')[0]),s=a?.byId.get(id);
      if(!s) fail(404,'SQUAD_NOT_FOUND','Historical squad was not found.');
      return {squad:s,cards:a.roster(s),compatibleFormations:a.compatibility(s),tactics:a.tactics(s),historicalClub:a.historicalClub(s)};
    }
    if(method==='POST'&&path==='/sessions') {
      limit('new:'+ip,45,60_000);
      const source=archive(body.competition);
      const mode=one(body.mode??'standard',['standard','daily','free'],'game mode');
      const league=requestedLeague(body,source.code);
      check(!league||mode!=='daily','Daily challenges are available for cup drafts.');
      const a=league?.archive??source;
      const leagueClubId=str(body.leagueClubId,'league club',160);
      const featured=leagueClubId ? league?.pool?.find(squad=>squad.squad_id===leagueClubId) : undefined;
      check(!leagueClubId||(featured&&mode==='standard'),'Choose a club from the selected season for a standard campaign.');
      check(!league||league.draftAvailable!==false||featured,'Choose a club for this season.');
      const challenge=daily(source.code,dailyDate());
      if(mode==='daily'&&body.dailyChallengeId&&body.dailyChallengeId!==challenge.challengeId)
        fail(409,'DAILY_EXPIRED','This daily challenge has expired.');
      if(mode==='daily'&&completedDaily.get(challenge.challengeId,owner,accountUserId??null))
        fail(409,'DAILY_COMPLETED','You already finished today’s challenge.');
      const s=session(a,mode==='daily'?{...body,...challenge,mode,
        formation:body.formation??challenge.formation,style:body.style??challenge.style}:{...body,mode},
        {...(mode==='daily'?{seed:challenge.seed,dailyChallengeId:challenge.challengeId}:leagueSetup(league)),accountUserId});
      validateLeagueTactics(league,s,s.aiOpponentRange,featured?.squad_id);
      if(s.aiTacticsSource==='historical'&&s.aiOpponentRange&&!a.squads.some(squad=>
        inDraftEditionRange(squad.edition_year,s.aiOpponentRange)&&archivedAiTactics(a,squad)))
        fail(422,'HISTORICAL_TACTICS_UNAVAILABLE','The selected range has no opponents with historical tactics. Choose a wider range.');
      if(featured) {
        const team=historicalClubTeam(a,featured);
        const shape=Object.hasOwn(FORMATIONS,team.formation)?team.formation:s.formation;
        const style=appMindset[team.plan.mindset]??s.style;
        const picked=appPlaystyle[team.plan.playstyle];
        const playstyle=PLAYSTYLES[style].some(([id])=>id===picked)?picked:PLAYSTYLES[style][0][0];
        Object.assign(s,{historicalClub:true,featuredSquad:featured,teamName:featured.team_name,status:'ready_to_simulate',
          style,playstyle,formation:shape,slots:emptySlots(shape)});
      }
      const startingSquad=s.manualSquadId??s.freeSquads?.[0]?.squad_id;
      if(startingSquad&&body.deferFirstDraw!==true) roll(a,s,{rerollKind:'initial',manualSquadId:startingSquad});
      store.save(s,owner);return draftResponse(s);
    }
    const lineupPath=/^\/friends\/rooms\/([A-Z2-9]{7})\/members\/([a-f0-9-]{36})\/lineup$/.exec(path);
    if(method==='GET'&&lineupPath) return roomLineup(requireRoom(lineupPath[1],owner),lineupPath[2]);
    const roomPath=/^\/friends\/rooms\/([A-Z2-9]{7})(\/leave|\/dissolve|\/preview|\/ready|\/start-draft|\/restart-draft|\/squads)?$/.exec(path);
    if(roomPath) {
      const [,code,action]=roomPath;
      if(method==='GET'&&!action) return roomView(requireRoom(code,owner),owner);
      if(method==='GET'&&action==='/preview') {
        limit('room-preview:'+ip,60,60_000);
        const room=store.room(code);
        if(!room) fail(404,'ROOM_NOT_FOUND','No room matches that code.');
        return {requiresPassword:Boolean(room.passwordHash)&&!room.members.some(m=>m.owner===owner),
          ...(room.mode==='free'?{mode:room.mode}:{})};
      }
      if(method==='POST'&&action==='/ready') return updateReady(requireRoom(code,owner),owner,body);
      if(method==='POST'&&action==='/start-draft') {
        const room=requireRoom(code,owner);
        if(room.host!==owner) fail(403,'HOST_ONLY','The host starts the draft.');
        if(room.status==='drafting'||room.status==='draft_complete') return roomView(room,owner);
        if(room.status!=='lobby'||!needsReady(room)||!room.members.every(m=>m.ready))
          fail(409,'ROOM_LOCKED','Wait until each manager is ready.');
        if(room.mode==='free') updateIndependentRoomProgress(room);
        else setTurn(room);
        return roomView(room,owner);
      }
      if(method==='POST'&&action==='/restart-draft') return restartRoomDraft(requireRoom(code,owner),owner,accountUserId);
      if(method==='POST'&&action==='/squads') return chooseRoomSquads(requireRoom(code,owner),owner,body);
      if(method==='POST'&&(action==='/leave'||action==='/dissolve'))
        return exitRoom(requireRoom(code,owner),owner,action==='/dissolve');
    }
    if(method==='POST'&&path==='/disputes') {
      limit('dispute:'+ip,8,60_000);
      const cardId=str(body.cardId,'card ID',220,{required:true});
      const source=cardId.split('/')[0];
      const catalog=archives[source]??leagues.get(source)?.archive;
      check(catalog?.findCard(cardId),'Unknown player card.');
      if(body.sessionId) store.session(str(body.sessionId,'session ID',50),owner);
      const disputeId=randomUUID(),submittedAt=now();
      const pick={cardId,reasonCategory:one(body.reasonCategory,['ovr_too_high','ovr_too_low','wrong_position','missing_chemistry','other'],'reason'),
        suggestedOvr:body.suggestedOvr===undefined?undefined:int(body.suggestedOvr,'rating',1,99),
        comment:str(body.comment,'comment',1000,{required:true}),submittedAt};
      store.db.prepare('INSERT INTO disputes VALUES(?,?,?)').run(disputeId,owner,JSON.stringify(pick));
      return {disputeId,submittedAt,status:'queued'};
    }
    const match=/^\/sessions\/([a-f0-9-]{36})(\/.*)?$/.exec(path);
    if(match) {
      const [,id,part]=match,s=store.session(id,owner);
      if(method==='POST'&&part==='/reset') {
        if(s.friendRoomCode) fail(409,'ROOM_LOCKED','Use the room controls for a shared draft.');
        if(s.locked||['simulating','completed'].includes(s.status))
          fail(409,errors.state,'Only an unplayed solo draft can be reset.');
        store.removeDraft(id);
        return {reset:true};
      }
      if(method==='GET'&&!part) {
        const archive=draftArchive(s);
        if(!s.locked&&s.status!=='completed') refreshChemistry(archive,s);
        return draftResponse(s,archive);
      }
      if(method==='GET'&&part==='/tactics') {
        if(!s.historicalClub&&s.telemetry.filledCount!==11)
          fail(409,errors.state,'Complete your XI before estimating match outcomes.');
        limit('tactics:'+owner,60,60_000);
        const archive=draftArchive(s);
        const {formation,style,playstyle}=setup({formation:params.get('formation')??undefined,
          style:params.get('style')??undefined,playstyle:params.get('playstyle')??undefined},s);
        const fixture=practiceFixture(archive,s,draftLeague(s));
        one(formation,fixture.formations,'compatible formation');
        return {historical:historicalOutcomes(archive,style,playstyle),odds:fixture.odds({formation,style,playstyle})};
      }
      if(part==='/practice'&&['GET','POST'].includes(method)) {
        if(s.status!=='ready_to_simulate'||!s.featuredSquad||(!s.historicalClub&&s.telemetry.filledCount!==11))
          fail(409,errors.state,'Prepare your XI for kickoff before playing a practice friendly.');
        limit('practice:'+owner,30,60_000);
        const saved=s.practice?.draftRevision===s.draftRevision?s.practice:null;
        const useLegacyChemistry=method==='POST'&&body.action==='resume'&&saved&&!saved.chemistryVersion;
        const practiceVersion=body.action==='reset'?tacticsEngineVersion:saved?.engineVersion??(saved?chemistryVersion:tacticsEngineVersion);
        const fixture=practiceFixture(draftArchive(s),s,draftLeague(s),Boolean(useLegacyChemistry),practiceVersion);
        const response=data=>({draftRevision:s.draftRevision,opponent:fixture.opponent,formations:fixture.formations,...data});
        if(method==='GET') return saved?response(saved):response({phase:'scouting',...fixture.scout()});
        draftable(s,body.revision);
        const action=one(body.action,['kickoff','resume','reset'],'practice action');
        if(action==='reset') {
          delete s.practice;
          store.save(s,owner);
          return response({phase:'scouting',...fixture.scout()});
        }
        if(action==='kickoff'&&saved) return response(saved);
        if(action==='resume'&&saved?.phase==='complete') return response(saved);
        if(action==='resume'&&saved?.phase!=='halftime') fail(409,errors.state,'Start the friendly before making halftime changes.');
        const hasTactics=body.style!==undefined||body.playstyle!==undefined||body.formation!==undefined;
        function practiceTactics(current) {
          const {formation,style,playstyle}=setup(body,current);
          return {formation:one(formation,fixture.formations,'compatible formation'),style,playstyle};
        }
        const openingTactics=action==='kickoff'&&hasTactics?practiceTactics(s):saved?.openingTactics;
        let halfTime, halftimeMindset;
        if(action==='resume'&&hasTactics) {
          if(s.editableTactics===false) fail(409,'TACTICS_LOCKED','Tactic changes are locked for this campaign.');
          const current=openingTactics??s;
          const settings=practiceTactics(current);
          halftimeMindset=settings.style;
          const formation=settings.formation===current.formation?undefined:settings.formation;
          halfTime={...engineTactics(settings.style,settings.playstyle),formation};
        }
        const phase=action==='kickoff'?'halftime':'complete';
        const match=fixture.play({interactive:phase==='halftime',openingTactics,halfTime});
        if(phase==='complete'&&JSON.stringify(match.events.filter(event=>event.minute<=45))!==JSON.stringify(saved.match.events))
          fail(409,errors.state,'The engine changed during this friendly. Start a new practice match.');
        s.practice={draftRevision:s.draftRevision,phase,match,engineVersion:practiceVersion,chemistryVersion:useLegacyChemistry?undefined:chemistryVersion,
          ...(openingTactics?{openingTactics}:{}),
          ...(halfTime?{halftimeMindset,halftimePlaystyle:appPlaystyle[halfTime.playstyle],halftimeFormation:halfTime.formation}:{})};
        store.save(s,owner);
        return response(s.practice);
      }
      if(method==='POST'&&part==='/next-season') {
        const prior=store.tournament(id)?.engine.season;
        if(s.status!=='completed'||!prior) fail(409,errors.state,'Finish the current league season first.');
        if(s.nextSeasonId) return draftResponse(store.session(s.nextSeasonId,owner));
        limit('new:'+ip,45,60_000);
        const league=requireLeague(prior.id,prior.editionYear??s.season?.editionYear);
        if(prior.clubs.some(club=>!league.archive.byId.has(club.id)))
          fail(409,errors.state,'The original clubs are unavailable in this league catalog.');
        const next=session(league.archive,s,{season:publicLeague(league),engineCompetition:league.competition,
          seasonCarry:{matchesTogether:prior.matchesTogether,clubs:prior.clubs},seed:randomBytes(8).toString('hex'),
          slots:s.slots,draftedPlayerIds:s.draftedPlayerIds,featuredSquad:s.featuredSquad,historicalClub:s.historicalClub,status:'ready_to_simulate',
          setupLocked:s.historicalClub?s.setupLocked:undefined,
          accountUserId});
        next.telemetry=telemetry(league.archive,next.slots,next);
        s.nextSeasonId=next.sessionId;
        store.save(next,owner);
        store.save(s,owner);
        return draftResponse(next);
      }
      const edit=draftEdits.get(method+' '+part);
      if(edit) {
        if(s.historicalClub&&part!=='/setup') fail(409,errors.state,'A historical club campaign uses the recorded club.');
        limit('draft-write:'+owner,90,60_000);
        draftable(s,body.revision);
        const a=draftArchive(s);
        const activeRoom=s.friendRoomCode?requireRoom(s.friendRoomCode,owner):null;
        const freeRoom=activeRoom?.mode==='free';
        const alternating=activeRoom&&usesTurns(activeRoom);
        if(freeRoom) {
          if(part==='/setup'||!['drafting','draft_complete'].includes(activeRoom.status)||!s.freeSquads?.length)
            fail(409,'ROOM_LOCKED','Complete your squad shortlist to draft in this room.');
        }
        if(alternating) {
          if(part==='/setup') fail(409,'ROOM_LOCKED','Use the room readiness screen to set your tactics.');
          const arranging=part==='/slots/swap'&&['drafting','draft_complete'].includes(activeRoom.status);
          if(!arranging&&(activeRoom.status!=='drafting'||activeRoom.turnSessionId!==id||
            (activeRoom.turnDeadline!==undefined&&activeRoom.turnDeadline<=clock()))) {
            fail(409,'NOT_YOUR_TURN','Wait for your next pick.');
          }
        }
        if(part==='/setup') {
          if(draftSetupLocked(s)) fail(409,'DRAFT_SETUP_LOCKED','Draft setup is locked.');
          if(body.lockSetup!==undefined) check(body.lockSetup===true,'Confirm the draft setup to lock it.');
          if(body.teamName!==undefined&&activeRoom) {
            const name=str(body.teamName,'team name',40,{required:true});
            if(activeRoom.members.some(m=>m.owner!==owner&&normalize(store.memberDraft(m.sessionId).teamName)===normalize(name)))
              fail(409,'TEAM_NAME_TAKEN','This team name is already in use.');
          }
        }
        if(edit(a,s,body)!==false) {
          if(freeRoom&&alternating&&['/picks','/slots/swap'].includes(part))
            check(freeLineupPlan(a,s).every(({player})=>player),'Choose a player and slot that leave every remaining position fillable from your shortlist.');
          if((freeRoom||alternating)&&part==='/picks') {
            commitRoomPick(activeRoom,s,owner,false);
            return draftResponse(s,a);
          }
          if(part==='/setup'&&body.lockSetup===true) s.setupLocked=true;
          s.draftRevision++;
          store.save(s,owner);
        }
        return draftResponse(s,a);
      }
      if(method==='POST'&&part==='/simulate/start') return kickoff(s,owner,body.revision,ip);
      if(part?.startsWith('/simulate/')) {
        const shared=store.tournament(s.completedTournamentId??s.friendRoomCode??id,method==='GET');
        if(!shared) fail(409,'SIMULATION_NOT_STARTED','The tournament has not started.');
        const t=viewerTournament(shared,s);
        if(method==='GET'&&part==='/simulate/state') return snapshot(t,s,owner);
        if(method==='GET'&&part==='/simulate/replays') return {rounds:t.engine.rounds.slice(0,t.cursor+1)
          .filter(r=>r.matches.length).map(r=>({label:r.label,matches:r.matches}))};
        if(method==='POST'&&part==='/simulate/tactics') return savePreMatchTactics(shared,s,owner,body);
        if(method!=='POST'||part!=='/simulate/advance') fail(404,'NOT_FOUND','Endpoint was not found.');
        const action=one(body.action,['next_match','continue_stage','skip_to_end','skip_match','skip_round','kickoff_prepared'],'simulation action');
        if(!t.personalPlayback&&t.host!==owner) fail(403,'HOST_ONLY','The host controls shared playback.');
        if(s.friendRoomCode&&!t.personalPlayback&&action.startsWith('skip_'))
          fail(409,errors.state,'Use your personal skip controls during shared playback.');
        int(body.revision,'simulation revision',1,Number.MAX_SAFE_INTEGER);
        if(body.revision!==t.revision||t.cursor===t.engine.rounds.length) return snapshot(t,s,owner);
        if(t.preparing) {
          if(action!=='kickoff_prepared') fail(409,'TACTICS_LOCKED','Start the prepared match to continue.');
          return startPreparedMatch(t,s,owner,body);
        }
        if(action==='kickoff_prepared') fail(409,'TACTICS_LOCKED','No match is being prepared.');
        const time=Date.now();
        const active=t.engine.rounds[t.cursor];
        const fixtures=playbackFixtures(t,active.matches);
        if(action==='continue_stage' ? active.phase!=='stage_transition' : !active.matches.length&&!(t.personalPlayback&&action==='skip_to_end'))
          fail(409,errors.state,'That playback action does not apply to this round.');
        const stage=active.matches[0]?.stageId;
        if((stage==='FINAL'||stage==='HISTORICAL_FINAL')&&(action==='skip_round'||action==='skip_to_end'))
          fail(409,errors.state,'Use Skip match to reveal the final result.');
        if(action==='skip_match') {
          const matchId=str(body.matchId,'match ID',100) ??
            viewerPlayback(fixtures,id)[t.playbackIndex??0].matchId;
          check(active.matches.some(m=>m.matchId===matchId),'Choose a match from the current round.');
          t.skippedMatchIds??=[];
          if(t.skippedMatchIds.includes(matchId)) return snapshot(t,s,owner);
          t.skippedMatchIds.push(matchId);
        } else if(action==='next_match'&&(t.playbackIndex??0)+1<fixtures.length) {
          t.playbackIndex=(t.playbackIndex??0)+1;
          t.startedAt=time+450;
        } else {
          const next=t.engine.rounds[t.cursor+1];
          if(t.editableTactics&&body.playbackMode==='manual'&&['next_match','continue_stage'].includes(action)&&
              next?.matches.some(match=>t.members.some(member=>!member.departed&&
                (member.sessionId===match.homeId||member.sessionId===match.awayId)))) {
            t.preparing={round:t.cursor+1,revision:t.revision+1,choices:{}};
            return savePlayback(t,s,owner);
          }
          if(action==='skip_round'||action==='skip_to_end') t.playbackResetRevision=t.revision+1;
          t.cursor++;
          if(action==='skip_to_end') t.cursor=t.engine.rounds.length;
          if(action==='skip_round'&&!t.engine.season) {
            while(t.engine.rounds[t.cursor]?.matches[0]?.stageId===stage) t.cursor++;
          }
          delete t.skippedMatchIds;
          delete t.playbackIndex;
          t.startedAt=time+450;
        }
        return t.personalPlayback?savePersonalPlayback(shared,t,s,owner):savePlayback(t,s,owner);
      } else if(method==='GET'&&part==='/sticker') {
        const result=decode(store.db.prepare('SELECT data FROM stickers WHERE session=? AND owner=?').get(id,owner));
        if(!result) fail(409,errors.state,'Finish the tournament to collect a sticker.');
        const engine=(!result.finishLabel&&!s.season||s.season&&result.finalLeaguePosition===undefined)
          ? store.tournament(s.completedTournamentId??s.friendRoomCode??id,true)?.engine : undefined;
        const placement=s.season?leagueFinish(engine,id):engine?{finishLabel:cupFinish(engine,id)}:{};
        return numbered({...result,...placement,seedNumber:result.seedNumber??s.seedNumber});
      }
      fail(404,'NOT_FOUND','Endpoint was not found.');
    }
    fail(404,'NOT_FOUND','Endpoint was not found.');
  }

  async function handle(method,path,params,body,owner,ip,cookie) {
    if(/^\/(?:account|ratings)(?:\/|$)/.test(path)||(community.enabled&&path==='/disputes'&&method==='POST')) {
      const response=await community.handle(method,path,params,body,owner,ip,cookie,communityLookup);
      if(response.status===202&&(path==='/disputes'||path==='/ratings/squads')) void community.sync();
      return {status:200,...response};
    }
    const roomToJoin=method==='POST'&&ROOM_JOIN.exec(path)?.[1];
    const startsDraft=method==='POST'&&(roomToJoin||path==='/friends/rooms'||path==='/sessions'||
      path.endsWith('/restart-draft')||path.endsWith('/next-season'));
    const readsStickers=community.enabled&&method==='GET'&&['/bootstrap','/album','/scorers'].includes(path);
    let user,accountStickers;
    if(startsDraft||readsStickers) {
      try {
        user=await community.userFor(cookie);
        if(readsStickers) {
          const filter=params.get('competition');
          accountStickers=await community.stickerRows(user,filter==='all'?null:filter,path!=='/scorers');
        }
      } catch(error) {
        if(path!=='/bootstrap') throw error;
        accountStickers=[];
      }
    }
    const accountUserId=user?._id;
    if(roomToJoin) return {status:200,data:await joinRoom(roomToJoin,owner,body,ip,accountUserId)};
    if(method==='POST'&&path==='/friends/rooms') return {status:201,data:await createRoom(body,owner,ip,accountUserId)};
    const queriedRoom=/^\/friends\/rooms\/([A-Z2-9]{7})$/.exec(path)?.[1];
    const editedDraft=method!=='GET'&&/^\/sessions\/([a-f0-9-]{36})\/(?:setup|picks|roll|slots\/swap|simulate\/start)$/.exec(path)?.[1];
    const timedRoom=queriedRoom ? requireRoom(queriedRoom,owner).roomCode
      : editedDraft ? store.session(editedDraft,owner).friendRoomCode : null;
    if(timedRoom) expireTurn(timedRoom);
    const dispatch=()=>routes(method,path,params,body,owner,ip,{accountUserId,accountStickers});
    try {
      const result=method==='GET'?dispatch():store.transaction(dispatch);
      return {status:method==='POST'&&path==='/disputes'?202:method==='POST'&&path==='/sessions'?201:200,data:result};
    } catch(error) {
      if(error instanceof OpponentPoolError) fail(422,'OPPONENT_RANGE_TOO_SMALL',error.message);
      if(error instanceof OriginalTacticsUnavailable) fail(422,'HISTORICAL_TACTICS_UNAVAILABLE',error.message);
      throw error;
    }
  }

  const timer=setInterval(()=>{
    for(const {code} of store.expiredRooms(clock())) {
      try {expireTurn(code);}
      catch(error) {console.error('Timed draft update failed',error);}
    }
    const time=clock();
    for(const [id,item] of store.replayCache) if(item.expiresAt<=time) store.replayCache.delete(id);
  },500).unref();

  function close() {
    clearInterval(timer);
    battle.close();
    community.close();
    recaps.close();
    store.db.close();
    for(const archive of new Set([...Object.values(archives),...Array.from(leagues.values(),league=>league.archive)])) archive.db.close();
  }

  return {handle, close, attachBattle:battle.attach};
}
