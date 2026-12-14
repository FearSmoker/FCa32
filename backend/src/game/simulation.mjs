import { createHash } from 'node:crypto';
import { FORMATIONS } from '../../../frontend/src/config/brand.ts';
import { describeDraftChemistry } from '../../../frontend/src/config/chemistryDisplay.ts';
import { completed } from '../db/catalog.mjs';
import { assignRoles } from './positions.mjs';
import * as engine from './engine/football-engine.mjs';
import { historicalProfile } from './engine/historical-profiles.mjs';
import { appMindset, appPlaystyle, engineCard, engineCompetition, engineConfig, engineTeam } from './engine/adapter.mjs';

export const clamp = (n, lo, hi) => Math.min(hi,Math.max(lo,n));
export const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : 0;
const round = n=>Math.round(n*100)/100;
export const chemistryVersion = 4;

export function rng(seed) {
  let state=createHash('sha256').update(seed).digest().readUInt32LE();
  return () => {
    state=(state+0x6D2B79F5)|0;
    let z=Math.imul(state^(state>>>15),1|state);
    z=(z+Math.imul(z^(z>>>7),61|z))^z;
    return ((z^(z>>>14))>>>0)/4294967296;
  };
}
export function shuffle(input, random) {
  const items=[...input];
  for(let i=items.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1));
    [items[i],items[j]]=[items[j],items[i]];
  }
  return items;
}
export function telemetry(archive, slots, setup = {}) {
  const filled=slots.filter(slot=>slot.card);
  const line=line=>filled.filter(slot=>slot.line===line).map(slot=>slot.card.ovr);
  const comp=setup.engineCompetition??engineCompetition(archive.code);
  const cfg=engineConfig(comp,setup.simulationPreset,undefined,setup.season?.editionYear);
  const matchesTogether=setup.seasonCarry?.matchesTogether??0;
  const team=setup.formation?engineTeam(archive,'Draft XI',setup.formation,slots,setup.style,setup.playstyle,matchesTogether):null;
  const cards=team?team.players.filter(Boolean):filled.map(slot=>engineCard(archive,slot.card));
  const activeEdges=[];
  for(const [i,a] of filled.entries()) for(const [j,b] of filled.entries()) {
    if(j<=i) continue;
    const pair=engine.pairChemistry(cards[i],cards[j],{cfg});
    if(!pair.seasons) continue;
    const link=archive.chem(a.card,b.card);
    activeEdges.push({fromSlotIndex:a.slotIndex,toSlotIndex:b.slotIndex,fromPlayerId:a.card.player_id,
      toPlayerId:b.card.player_id,sharedMatches:link?.sharedMatches??0,tier:link?.tier??'career'});
  }
  const exact=team&&filled.length===11?engine.teamRatings(team,comp,{cfg}):null;
  const chemistry=engine.lineupChemistryBreakdown(team?.players??cards,archive.code);
  const chemistryIds=new Map(cards.map(card=>[card.id,card.pid]));
  const rating=values=>values.length?Math.round(mean(values)):null;
  return {filledCount:filled.length,totalSlots:11,overallRating:rating(cards.map(card=>card.ovr)),chemistryVersion,
    attackRating:exact?Math.round(exact.attack):rating(line('FW')),
    midfieldRating:exact?Math.round(exact.midfield):rating(line('MF')),
    defenseRating:exact?Math.round(exact.defence):rating([...line('DF'),...line('GK')]),
    chemistryScore:exact?.historicalChemistry??chemistry.score,
    chemistryBonus:exact?round(mean(Object.values(exact.parts).map(part=>part.chemistry))):0,
    ...describeDraftChemistry(slots,activeEdges,chemistry,card=>chemistryIds.get(card.card_id)??card.player_id)};
}

export function makeTeam(archive, summary, slots, mindset, playstyle, tacticsSource='manager') {
  return {...summary,tacticsSource,ovr:mean(slots.map(slot=>slot.card.ovr)),
    plan:engineTeam(archive,summary.name,summary.formation,slots,mindset,playstyle,summary.matchesTogether),
    canAdapt:tacticsSource==='Archive selection'};
}

export function filledSlots(formation,cards) {
  const slots=FORMATIONS[formation].slots;
  const assigned=assignRoles(slots,cards);
  return slots.map((slot,index)=>({...slot,card:assigned[index]}));
}

function ratingRank(card,squad) {
  return card.ovr*.45+card.starts/Math.max(1,squad.played_matches)*38+
    Math.min(1,card.minutes_played/(90*Math.max(1,squad.played_matches)))*12+
    card.appearances/Math.max(1,squad.played_matches)*5-(card.position_is_estimated?4:0);
}
export function aiTeam(archive,squad) {
  const recorded=archive.tactics(squad);
  const shapeFrequency=new Map();
  for(const [label,count] of Object.entries(recorded?.formation_counts??{})) {
    const shape=label.match(/^\d(?:-\d)+/)?.[0];
    if(shape) shapeFrequency.set(shape,(shapeFrequency.get(shape)??0)+count);
  }
  const profile=recorded?{
    shapes:[...shapeFrequency].sort((a,b)=>b[1]-a[1]).map(([shape])=>shape),mindset:recorded.mindset,play:recorded.playstyle,
    source:recorded.evidence_type==='documented_coach_season'?'Documented coach tactics':'Estimated season tactics',
  }:historicalProfile(squad.team_code,squad.edition_year);
  const cards=[...archive.roster(squad)].sort((a,b)=>ratingRank(b,squad)-ratingRank(a,squad));
  const shapes=archive.compatibility(squad);
  if(!shapes.length) return null;
  const order=squad.edition_year<1970?['4-2-4','4-3-3','3-4-3','4-4-2']:
    squad.edition_year<2004?['4-4-2','3-5-2','4-3-3','4-5-1']:['4-2-3-1','4-3-3','3-4-2-1','5-3-2'];
  const formation=[...(profile?.shapes??[profile?.shape]),...order,...shapes].find(s=>shapes.includes(s));
  const slots=filledSlots(formation,cards);
  return {...makeTeam(archive,{id:squad.squad_id,name:squad.team_name,code:squad.team_code,country:squad.country_code,
    edition:squad.edition,clubId:squad.team_id,formation},slots,profile?.mindset??'balanced',profile?.play??'mid_block',
    profile?.source??'Archive selection'),isAi:true};
}

export function opponents(archive, count, excluded, random, pool=archive.squads) {
  const eras=new Map();
  for(const s of shuffle(pool.filter(s=>completed(s)&&!excluded.has(s.team_id)&&
      Object.values(FORMATIONS).some(f=>archive.coversRoles(s,f.slots))),random)) {
    const era=Math.floor(s.edition_year/10);
    if(!eras.has(era)) eras.set(era,[]);
    eras.get(era).push(s);
  }
  const picked=[];
  function select(squad) {
    if(excluded.has(squad.team_id)) return false;
    const team=aiTeam(archive,squad);
    if(!team) return false;
    picked.push(team);
    excluded.add(squad.team_id);
    return true;
  }
  for(const decade of shuffle([...eras.keys()],random)) {
    if(picked.length>=count) break;
    eras.get(decade).some(select);
  }
  const others=shuffle([...eras.values()].flat(),random);
  for(const squad of others) {
    if(picked.length===count) break;
    select(squad);
  }
  if(picked.length!==count) throw new Error('Insufficient distinct historical squads for this format');
  return picked;
}

const eventNames={red:'red_card',yellow:'yellow_card',penaltyMissed:'penalty_missed'};
export function replay(home,away,id,result,ratings,cfg,penalties) {
  const [homeGoals,awayGoals]=result.score;
  const possession=Math.round(result.possession*100);
  const anonymous=new Set([home,away].flatMap(team=>team.plan.players.filter(player=>player.anonymous).map(player=>player.id)));
  const replayEvent=(event,id)=>{
    const team=event.side==='home'?home:away;
    const hidePlayer=team.clubOnly||anonymous.has(event.cardId);
    const hideAssist=team.clubOnly||anonymous.has(event.assistCardId);
    return {id,minute:event.minute,type:event.penalty?'penalty_goal':eventNames[event.type]??event.type,side:event.side,
      playerName:hidePlayer?undefined:event.player,cardId:hidePlayer?undefined:event.cardId,
      assistPlayerName:hideAssist?undefined:event.assist??undefined,assistCardId:hideAssist?undefined:event.assistCardId,
      scored:event.scored,secondYellow:event.secondYellow};
  };
  const events=result.events.map((event,index)=>replayEvent(event,id+'-'+index));
  const pitchTeam=team=>({
    mindset:appMindset[team.plan.mindset],
    lineup:cfg.formations?.[team.plan.formation]?.map((slot,index)=>({
      id:team.plan.players[index]?.anonymous?undefined:team.plan.players[index]?.id,
      role:slot.pos==='CDM'?'DM':slot.pos==='CAM'?'AM':slot.pos,x:slot.x,y:100-slot.y,
    })),
  });
  const metrics=(team,i)=>({chances:result.shots[i],shotsOnTarget:result.shotsOnTarget[i],
    expectedGoals:round(result.xg[i]),possession:i===0?possession:100-possession,ovr:Math.round(team.ovr),
    chemistry:ratings[i].historicalChemistry??engine.chemistryMeter(ratings[i].chemistry,cfg.chem.neutral),
    fit:Math.round(ratings[i].styleFit*100),
    playstyle:appPlaystyle[team.plan.playstyle]});
  const tactics=team=>({formation:team.plan.formation,tacticsSource:team.tacticsSource});
  return {matchId:id,homeId:home.id,awayId:away.id,homeTeamName:home.name,awayTeamName:away.name,
    homeTeamCode:home.code,awayTeamCode:away.code,homeEdition:home.edition,awayEdition:away.edition,
    homeCountryCode:home.country,awayCountryCode:away.country,homeGoals,awayGoals,duration:result.minute,
    events,penalties:penalties?{home:penalties[0],away:penalties[1]}:undefined,
    homeTactics:tactics(home),awayTactics:tactics(away),metrics:{home:metrics(home,0),away:metrics(away,1)},
    pitch:{home:pitchTeam(home),away:pitchTeam(away),
      fouls:result.fouls?.map((event,index)=>replayEvent(event,id+'-foul-'+index))??[]}};
}

export function fixturePlans(home,away,{competition,neutral,decisive,cfg,seed,aiFormation=false,lockedAiPlans}) {
  const plan=(team,other,venue)=>{
    if(!team.canAdapt&&!(aiFormation&&team.isAi)) return team;
    const locked=lockedAiPlans?.get(team.id);
    if(locked) return {...team,plan:{...team.plan,...locked},tacticsSource:'Opponent-aware assistant'};
    const options={cfg,venue:neutral||engine.COMPETITIONS[competition].neutral?'neutral':venue,
      objective:decisive?'win':'points',caution:6,level:.98,pickFormation:aiFormation,rng:rng(seed+'|tactics|'+team.id)};
    const chosen=engine.aiTactics(team.plan,other.plan,competition,options);
    const {formation,players,mindset,playstyle}=chosen;
    lockedAiPlans?.set(team.id,{formation,players,mindset,playstyle});
    return {...team,plan:chosen,tacticsSource:'Opponent-aware assistant'};
  };
  return [plan(home,away,'home'),plan(away,home,'away')];
}

export function simulateMatch(home,away,{id,seed,competition='ucl',cfg=engineConfig(competition),
  neutral=false,decisive=false,lead=0,halfTime,interactive=false,aiFormation,lockedAiPlans}) {
  const random=rng(seed+'|match|'+id);
  const sides=fixturePlans(home,away,{competition,neutral,decisive,cfg,seed:seed+'|'+id,aiFormation,lockedAiPlans});
  const [a,b]=sides.map(side=>side.plan);
  const ratings=[a,b].map(plan=>engine.teamRatings(plan,competition,{cfg}));
  const match=engine.createMatch(a,b,{competition,neutral,lead,cfg,rng:random,ratings:{home:ratings[0],away:ratings[1]}});
  if(interactive) return {...replay(...sides,id,match.playTo(45),ratings,cfg),winnerId:null};
  if(halfTime) {
    match.playTo(45);
    match.setTactics('home',halfTime);
  }
  let result=match.playTo(90);
  let penalties;
  if(decisive&&result.score[0]+lead===result.score[1]) {
    result=match.playTo(120);
    if(result.score[0]+lead===result.score[1]) {
      const shoot=match.shootout();
      result.events.push(...shoot.events);
      penalties=shoot.score;
    }
  }
  const [h,v]=result.score, margin=h+lead-v;
  return {...replay(...sides,id,result,ratings,cfg,penalties),
    winnerId:margin>0?home.id:margin<0?away.id:penalties?(penalties[0]>penalties[1]?home.id:away.id):null};
}
