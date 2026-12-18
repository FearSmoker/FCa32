import { readFileSync } from 'node:fs';
import { START_LABELS } from '../../../frontend/src/config/tactics.ts';
import { isCupCompetition, isNationalCup, supportsCupStart } from '../../../frontend/src/config/brand.ts';
import { completed } from '../db/catalog.mjs';
import { engineCompetition, engineConfig } from './engine/adapter.mjs';
import { archivedAiTactics, originalAiTactics, OriginalTacticsUnavailable } from './engine/historical-ai-tactics.mjs';
import { aiTeam, campaignFixtureOptions, chemistryVersion, fixturePlans, opponentRangePool, opponents, OpponentPoolError, replay, rng, shuffle, simulateMatch } from './simulation.mjs';
import { historicalClubTeam, legacyLeagueConfig } from './historical-clubs.mjs';
import { aiTactics, historicalCampaignTacticsVersion, leagueTacticsFallbackVersion, simulateLeague, tacticsEngineVersion } from './engine/football-engine.mjs';

const thirdTable=JSON.parse(readFileSync(new URL('../../db/reference/worldcup-third-places.json',import.meta.url),'utf8'));
const GROUPS='ABCDEFGHIJKL';
const THIRD_COLUMNS='ABDEGIKL';
const sizes={full:0,KO_PO:24,R32:32,R16:16,QF:8,SF:4,FINAL:2};
const fullSize={ucl:36,worldcup:48,euro:24,copa:16};
export const roomCapacity=(start,competition)=>Math.min(8,sizes[start] || fullSize[competition] || 48);
export const validStart=(comp,start)=>isCupCompetition(comp)&&typeof start==='string'&&Object.hasOwn(sizes,start)&&supportsCupStart(comp,start);

const dayVenue=(edge,id)=>edge[0]===id?1:edge[1]===id?-1:0;
export function leagueSchedule(teams,random) {
  // Four groups of nine. The two pairs of pots each share four matchdays:
  // two matchings of each nine-cycle, its closing edge, and two cross-pot permutations.
  const intraA=[],intraB=[],mixed=[],cross=[];
  for(const [a,b] of [[0,1],[2,3]]) {
    for(const p of [a,b]) {
      for(let i=0;i<8;i++)
        (i%2?intraB:intraA).push([p*9+i,p*9+i+1]);
      mixed.push([p*9+8,p*9]);
    }
    intraA.push([a*9+8,b*9+8]); intraB.push([a*9,b*9]);
    for(let i=1;i<8;i++) mixed.push([a*9+i,b*9+i]);
    for(let i=0;i<9;i++) cross.push([b*9+(i+1)%9,a*9+i]);
  }
  const other=[];
  for(const row of [[[0,2],[1,3]],[[0,3],[1,2]]]) {
    const first=[],second=[];
    for(const [a,b] of row) for(let i=0;i<9;i++) {
      first.push([a*9+i,b*9+i]); second.push([b*9+(i+2)%9,a*9+i]);
    }
    other.push([first,second]);
  }
  const [first,last]=shuffle(other,random).map(pair=>shuffle(pair,random));
  const middle=[intraA,intraB,mixed,cross];
  const venues=new Map([...first,...last,...middle].map(day=>[day,teams.map((_,id)=>day.reduce((side,f)=>side+dayVenue(f,id),0))]));
  let calendar,best=Infinity;
  for(let iteration=0;iteration<40;iteration++) {
    const candidate=[...first,...shuffle(middle,random),...last];
    let penalty=0;
    for(let i=0;i<36;i++) {
      const sequence=candidate.map(day=>venues.get(day)[i]);
      for(let d=2;d<8;d++) if(sequence[d]===sequence[d-1]&&sequence[d]===sequence[d-2]) penalty++;
    }
    if(penalty<best) { calendar=candidate; best=penalty; }
    if(!best) break;
  }
  const pots=Array.from({length:4},(_,i)=>shuffle(teams.slice(i*9,i*9+9),random));
  const slots=pots.flat();
  const edges=calendar.flat();
  const neighbors=Array.from({length:36},(_,id)=>edges.flatMap(([h,a])=>h===id?[a]:a===id?[h]:[]));
  const drawPenalty=()=>slots.reduce((total,team,i)=>{
    const counts=new Map();
    for(const n of neighbors[i]) {
      const nation=slots[n].country;
      if(nation&&nation!=='unknown') counts.set(nation,(counts.get(nation)??0)+1);
    }
    return total+8*(counts.get(team.country)??0)+[...counts.values()].reduce((sum,n)=>sum+Math.max(0,n-2),0);
  },0);
  let cost=drawPenalty(),bestCost=cost,bestSlots=[...slots];
  for(let step=0;step<1800&&bestCost;step++) {
    const pot=Math.floor(random()*4)*9;
    const x=pot+Math.floor(random()*9),y=pot+Math.floor(random()*9);
    [slots[x],slots[y]]=[slots[y],slots[x]];
    const next=drawPenalty();
    if(next<=cost||random()<Math.exp((cost-next)/(1.8*(1-step/1800)+.08))) {
      cost=next;
      if(cost<bestCost) { bestCost=cost; bestSlots=[...slots]; }
    } else [slots[x],slots[y]]=[slots[y],slots[x]];
  }
  return calendar.map(day=>day.map(([a,b])=>[bestSlots[a],bestSlots[b]]));
}

function blank(team) {
  return {squadId:team.id,teamName:team.name,teamCode:team.code,countryCode:team.country,edition:team.edition,
    group:team.group,played:0,won:0,drawn:0,lost:0,goalDifference:0,points:0,gf:0,awayGoals:0,awayWins:0,discipline:0};
}
const leaguePoints=(gf,ga,win,bonus)=> (gf>ga?win:Number(gf===ga))+
  Number(bonus==='three_goals'?gf>=3:bonus==='three_goal_win'&&gf-ga>=3);

function addResult(row,match,home,pointsForWin=3,bonusRule) {
  const [gf,ga]=home?[match.homeGoals,match.awayGoals]:[match.awayGoals,match.homeGoals];
  row.played++;row.gf+=gf;row.goalDifference+=gf-ga;
  row.won+=Number(gf>ga);row.drawn+=Number(gf===ga);row.lost+=Number(gf<ga);
  row.points+=leaguePoints(gf,ga,pointsForWin,bonusRule);
  if(!home) { row.awayGoals+=gf;row.awayWins+=Number(gf>ga); }
  row.discipline+=match.events.reduce((sum,e)=>sum+(e.side===(home?'home':'away')?
    e.type==='red_card'?(e.secondYellow?2:3):e.type==='yellow_card'?1:0:0),0);
}
function compareAxes(a,b,keys) {
  for(const key of keys) if(a[key]!==b[key]) return b[key]-a[key];
  return 0;
}
function tieBreakGroup(rows,matches,seedOrder,comp) {
  // CONMEBOL 2024, Article 24. Overall goal difference and goals precede head-to-head.
  const copa=comp==='copa';
  const overall=copa?['points','goalDifference','gf']:['points'];
  const byOverall=Map.groupBy(rows,row=>overall.map(key=>row[key]).join('/'));
  const order=(a,b)=>seedOrder[a.squadId]-seedOrder[b.squadId];
  const discipline=copa?new Map(rows.map(row=>[row.squadId,[0,0]])):null;
  if(discipline) for(const match of matches) for(const event of match.events) {
    const count=discipline.get(event.side==='home'?match.homeId:match.awayId);
    if(count&&event.type==='red_card') count[0]++;
    else if(count&&event.type==='yellow_card') count[1]++;
  }
  const final=copa ? (a,b)=>{
    const [aRed,aYellow]=discipline.get(a.squadId),[bRed,bYellow]=discipline.get(b.squadId);
    return aRed-bRed||aYellow-bYellow||order(a,b);
  } : (a,b)=>compareAxes(a,b,['goalDifference','gf'])||a.discipline-b.discipline||order(a,b);
  function headToHead(tied) {
    if(tied.length<2) return tied;
    const mini=new Map(tied.map(r=>[r.squadId,{...r,played:0,won:0,drawn:0,lost:0,gf:0,goalDifference:0,points:0}]));
    for(const m of matches) if(mini.has(m.homeId)&&mini.has(m.awayId)) {
      addResult(mini.get(m.homeId),m,true);
      addResult(mini.get(m.awayId),m,false);
    }
    const direct=(a,b)=>compareAxes(mini.get(a.squadId),mini.get(b.squadId),['points','goalDifference','gf']);
    if(copa) return tied.sort((a,b)=>direct(a,b)||final(a,b));
    const groups=Map.groupBy(tied,r=>{
      const t=mini.get(r.squadId);
      return [t.points,t.goalDifference,t.gf].join('/');
    });
    if(groups.size===1) return tied.sort(final);
    return [...groups.values()].sort(([a],[b])=>direct(a,b))
      .flatMap(headToHead);
  }
  return [...byOverall.values()].sort(([a],[b])=>compareAxes(a,b,overall)).flatMap(headToHead);
}

function standings(teams,matches,comp,seedOrder) {
  const lookup=new Map(teams.map(t=>[t.id,blank(t)]));
  const schedule=new Map(teams.map(t=>[t.id,[]]));
  for(const m of matches) {
    addResult(lookup.get(m.homeId),m,true);
    addResult(lookup.get(m.awayId),m,false);
    schedule.get(m.homeId).push(m.awayId);
    schedule.get(m.awayId).push(m.homeId);
  }
  const all=[...lookup.values()];
  if(isNationalCup(comp)) return [...Map.groupBy(all,r=>r.group)].sort(([a],[b])=>a.localeCompare(b))
    .flatMap(([,rows])=>tieBreakGroup(rows,matches,seedOrder,comp).map((r,i)=>({...r,rank:i+1})));
  for(const r of all) for(const key of ['points','goalDifference','gf'])
    r['opp_'+key]=schedule.get(r.squadId).reduce((sum,id)=>sum+lookup.get(id)[key],0);
  all.sort((a,b)=>compareAxes(a,b,['points','goalDifference','gf','awayGoals','won','awayWins','opp_points','opp_goalDifference','opp_gf'])||
    a.discipline-b.discipline||seedOrder[a.squadId]-seedOrder[b.squadId]);
  return all.map((r,i)=>({...r,rank:i+1,zone:i<8?'direct_ko':i<24?'playoff':'eliminated'}));
}

const fifaR32=[
  ['2A','2B'],['1E','3E'],['1F','2C'],['1C','2F'],['1I','3I'],['2E','2I'],['1A','3A'],['1L','3L'],
  ['1D','3D'],['1G','3G'],['2K','2L'],['1H','2J'],['1B','3B'],['1J','2H'],['1K','3K'],['2D','2G'],
];
const fifaNext=[
  [[74,77],[73,75],[76,78],[79,80],[83,84],[81,82],[86,88],[85,87]],
  [[89,90],[93,94],[91,92],[95,96]],[[97,98],[99,100]],[[101,102]],
];
const stages=['R32','R16','QF','SF','FINAL'];
// UEFA EURO regulations 21.05, in the order WB, WC, WE, WF.
const euroThirds={ABCD:'ADBC',ABCE:'AEBC',ABCF:'AFBC',ABDE:'DEAB',ABDF:'DFAB',ABEF:'EFBA',
  ACDE:'EDCA',ACDF:'FDCA',ACEF:'EFCA',ADEF:'EFDA',BCDE:'EDBC',BCDF:'FDCB',BCEF:'FECB',BDEF:'FEDB',CDEF:'FEDC'};
export function createTournament(archive, humans, start, seed, preset='realistic', planAt, engineVersion=tacticsEngineVersion, aiLegTactics, aiOpponentRange, aiTacticsSource) {
  const comp=archive.code, random=rng(seed+'|draw'), rounds=[], ties=[];
  const competition=engineCompetition(comp);
  const editionYear=archive.international&&aiOpponentRange?.from===aiOpponentRange?.to ? aiOpponentRange?.from : undefined;
  const cfg=engineConfig(competition,preset,undefined,editionYear,engineVersion);
  cfg.useLegacyChemistry=engineVersion<chemistryVersion;
  const requestedStart=start;
  let size=sizes[start]||fullSize[comp];
  const historical=aiTacticsSource==='historical';
  let pool=aiOpponentRange?opponentRangePool(archive,aiOpponentRange):undefined;
  if(historical) pool=(pool??archive.squads.filter(completed)).filter(squad=>archivedAiTactics(archive,squad));
  const ai=opponents(archive,size-humans.length,new Set(humans.flatMap(t=>t.clubId?[t.clubId]:[])),random,
    pool,{custom:Boolean(aiOpponentRange)||historical,legacyTactics:cfg.legacyTactics});
  if(humans.length+ai.length<size) {
    start=['R32','KO_PO','R16','QF','SF','FINAL'].find(stage=>validStart(comp,stage)&&
      sizes[stage]>=humans.length&&sizes[stage]<=humans.length+ai.length);
    if(!start) {
      if(historical) throw new OriginalTacticsUnavailable('The selected range has too few opponents with historical tactics. Choose a wider range.');
      throw new OpponentPoolError('The AI opponent range has too few distinct squads for these managers. Choose a wider range.');
    }
    size=sizes[start];
  }
  const teams=shuffle([...humans,...ai.slice(0,size-humans.length)],random);
  const map=new Map(teams.map(t=>[t.id,t]));
  const seeded=[...teams].sort((a,b)=>b.ovr-a.ovr);
  const groupTieOrder=comp==='copa'?shuffle(teams,rng(seed+'|group-ties')):seeded;
  const seedOrder=Object.fromEntries(groupTieOrder.map((t,i)=>[t.id,i]));
  const games=new Map();
  const useWorldCupPolicy=isNationalCup(comp)&&engineVersion>=historicalCampaignTacticsVersion&&Boolean(aiLegTactics);
  const fixtureOptions=(historical||useWorldCupPolicy) ? campaignFixtureOptions(aiLegTactics??'locked',{
    historical, aiFormation:useWorldCupPolicy&&!historical, shortlist:useWorldCupPolicy&&!historical,
  }) : undefined;
  let table=[],championId,thirdPlaceId;
  const play=(a,b,id,code,options={},round=rounds.length)=>{
    const experienced=team=>({...team,plan:{...team.plan,...planAt?.(team.id,round),matchesTogether:games.get(team.id)??0}});
    const match=simulateMatch(experienced(a),experienced(b),{id,seed,competition,cfg,recordLiveStats:true,
      extraTime:comp!=='copa'||code==='FINAL',...options,...fixtureOptions?.(a,b)});
    for(const team of [a,b]) games.set(team.id,(games.get(team.id)??0)+1);
    return {...match,stageId:code,stageLabel:START_LABELS[code]??(comp==='ucl'?'League Phase':'Group Stage')};
  };
  function knockout(pairs,stage,{twoLegged=false,number=1,homeIndex=()=>1}={}) {
    const day1=[],day2=[],winners=[],losers=[];
    pairs.forEach(([left,right],i)=>{
      const tieId=stage+'-'+(number+i);
      const secondHome=homeIndex(i);
      const [a,b]=twoLegged&&secondHome===0?[right,left]:[left,right];
      const aiFormation=!historical&&twoLegged&&Boolean(aiLegTactics);
      const lockedAiPlans=aiFormation&&aiLegTactics==='locked'?new Map():undefined;
      const first=play(a,b,tieId+'-1',stage,{decisive:!twoLegged,neutral:!twoLegged,aiFormation,lockedAiPlans});
      first.roundLabel=first.stageLabel+(twoLegged?' · Leg 1':'');
      const last=twoLegged?play(b,a,tieId+'-2',stage,
        {decisive:true,lead:first.awayGoals-first.homeGoals,aiFormation,lockedAiPlans},rounds.length+1):first;
      if(twoLegged) {
        last.roundLabel=last.stageLabel+' · Leg 2';
        first.aggregate={home:first.homeGoals,away:first.awayGoals,leg:1};
        last.aggregate={home:first.awayGoals+last.homeGoals,away:first.homeGoals+last.awayGoals,leg:2};
      }
      day1.push(first);
      if(twoLegged) day2.push(last);
      winners.push(map.get(last.winnerId));
      losers.push(last.winnerId===a.id?b:a);
      const totals=twoLegged?[last.aggregate.away,last.aggregate.home]:[last.homeGoals,last.awayGoals];
      ties.push({tieId,roundCode:stage,roundLabel:first.stageLabel,homeId:a.id,awayId:b.id,homeTeamName:a.name,homeTeamCode:a.code,
        homeEdition:a.edition,homeCountryCode:a.country,awayTeamName:b.name,awayTeamCode:b.code,awayEdition:b.edition,
        awayCountryCode:b.country,scoreDisplay:totals.join('–')+(last.penalties?' (pens)':''),
        winnerSide:last.winnerId===a.id?'home':'away', firstIndex:rounds.length,doneIndex:rounds.length+Number(twoLegged)});
    });
    rounds.push({label:day1[0].roundLabel,matches:day1,phase:'knockout_stage'});
    if(twoLegged) rounds.push({label:day2[0].roundLabel,matches:day2,phase:'knockout_stage'});
    return {winners,losers};
  }
  if(start==='full') {
    let calendar;
    if(comp==='ucl') calendar=leagueSchedule(seeded,random);
    else {
      const groups=size/4;
      const pots=Array.from({length:4},(_,i)=>shuffle(seeded.slice(i*groups,(i+1)*groups),random));
      calendar=[[],[],[]];
      for(let i=0;i<groups;i++) {
        const [a,b,c,d]=pots.map(p=>p[i]);
        for(const t of [a,b,c,d]) t.group=GROUPS[i];
        calendar[0].push([a,b],[c,d]);calendar[1].push([a,c],[d,b]);calendar[2].push([d,a],[b,c]);
      }
    }
    const all=[];
    for(const [i,day] of calendar.entries()) {
      const label=(comp==='ucl'?'League Matchday ':'Group Matchday ')+(i+1);
      const matches=day.map(([a,b],j)=>({...play(a,b,'phase-'+(i+1)+'-'+(j+1),'GROUP',{neutral:isNationalCup(comp)}),roundLabel:label}));
      all.push(...matches);
      table=standings(teams,all,comp,seedOrder);
      rounds.push({label,matches,table,phase:'league_phase'});
    }
    if(comp==='ucl') {
      rounds.push({label:'League Phase Complete',matches:[],table,phase:'stage_transition'});
    } else {
      rounds.push({label:'Group Stage Complete',matches:[],table,phase:'stage_transition'});
    }
  }
  if(comp==='ucl'&&(start==='full'||start==='KO_PO')) {
    const ranked=start==='full'?table.map(r=>map.get(r.squadId)):seeded;
    const playoffs=[];
    for(let i=0;i<4;i++) {
      const lower=shuffle(ranked.slice(22-i*2,24-i*2),random);
      const higher=shuffle(ranked.slice(8+i*2,10+i*2),random);
      playoffs.push(...lower.map((t,j)=>[t,higher[j]]));
    }
    const advancing=knockout(playoffs,'KO_PO',{twoLegged:true}).winners;
    let pairs=[];
    const seeding=Array.from({length:4},(_,i)=>shuffle(ranked.slice((3-i)*2,(3-i)*2+2),random));
    for(const side of [0,1]) for(const i of [3,0,2,1]) {
      // Within each half, the 1/2 seed path crosses the 7/8 path and 3/4 crosses 5/6.

      pairs.push([advancing[i*2+side],seeding[i][side]]);
    }
    let winners=knockout(pairs,'R16',{twoLegged:true}).winners;
    winners=knockout(Array.from({length:4},(_,i)=>winners.slice(i*2,i*2+2)),'QF',
      {twoLegged:true,homeIndex:i=>i%2===0?0:1}).winners;
    winners=knockout([winners.slice(0,2),winners.slice(2,4)],'SF',{twoLegged:true,homeIndex:()=>0}).winners;
    championId=knockout([winners],'FINAL').winners[0].id;
  } else if(comp==='worldcup'&&start==='full') {
    const thirds=table.filter(r=>r.rank===3).sort((a,b)=>compareAxes(a,b,['points','goalDifference','gf'])||
      a.discipline-b.discipline||seedOrder[a.squadId]-seedOrder[b.squadId]).slice(0,8);
    const mapped=thirdTable[thirds.map(r=>r.group).sort().join('')];
    const ranked=new Map(table.map(r=>[r.rank+r.group,map.get(r.squadId)]));
    const slot=key=>ranked.get(key.startsWith('3')?'3'+mapped[THIRD_COLUMNS.indexOf(key[1])]:key);
    let result=knockout(fifaR32.map(([a,b])=>[slot(a),slot(b)]),'R32',{number:73});
    let offset=73;
    for(const [i,links] of fifaNext.entries()) {
      const next=[89,97,101,104][i];
      if(i===3) thirdPlaceId=knockout([result.losers],'THIRD',{number:103}).winners[0].id;
      result=knockout(links.map(pair=>pair.map(n=>result.winners[n-offset])),stages[i+1],{number:next});
      offset=next;
    }
    championId=result.winners[0].id;
  } else {
    let ordered=teams, losers=[], opening=start;
    if(start==='full') {
      const ranked=new Map(table.map(row=>[row.rank+row.group,map.get(row.squadId)]));
      if(comp==='euro') {
        const thirds=table.filter(row=>row.rank===3).sort((a,b)=>compareAxes(a,b,['points','goalDifference','gf','won'])
          || a.discipline-b.discipline || seedOrder[a.squadId]-seedOrder[b.squadId]).slice(0,4);
        const draw=euroThirds[thirds.map(row=>row.group).sort().join('')];
        const [b,c,e,f]=[...draw].map(group=>'3'+group);
        ordered=['1B',b,'1A','2C','1F',f,'2D','2E','1E',e,'1D','2F','1C',c,'2A','2B'].map(key=>ranked.get(key));
        opening='R16';
      } else {
        ordered=['1A','2B','1B','2A','1C','2D','1D','2C'].map(key=>ranked.get(key));
        opening='QF';
      }
    }
    for(const round of stages.slice(stages.indexOf(opening))) {
      const pairs=Array.from({length:ordered.length/2},(_,i)=>ordered.slice(i*2,i*2+2));
      if((comp==='worldcup'||comp==='copa')&&round==='FINAL'&&losers.length===2)
        thirdPlaceId=knockout([losers],'THIRD').winners[0].id;
      ({winners:ordered,losers}=knockout(pairs,round,{twoLegged:comp==='ucl'&&round!=='FINAL'}));
    }
    championId=ordered[0].id;
  }
  return {competition:comp,start,requestedStart,rounds,ties,championId,thirdPlaceId,table,engineVersion,preset,
    teams:teams.map(({plan,canAdapt,originalProfile,...rest})=>rest)};
}

export const playedBy=(engine,id,cursor)=>engine.rounds.slice(0,cursor+1).flatMap(r=>r.matches)
  .filter(m=>m.homeId===id||m.awayId===id);
export function cupFinish(engine,id) {
  const last=playedBy(engine,id,engine.rounds.length-1).at(-1)?.stageId;
  if(id===engine.championId) return 'Champions';
  if(last==='FINAL') return 'Runner-up';
  if(last==='THIRD') return id===engine.thirdPlaceId?'Semi-finals (3rd)':'Semi-finals (4th)';
  if(last==='GROUP') return engine.competition==='ucl'?'League Phase':'Group Stage';
  return START_LABELS[last]??'Campaign Complete';
}
export function recordFor(matches,id,pointsForWin=3,bonusRule) {
  const record={wins:0,draws:0,losses:0,goalsFor:0,goalsAgainst:0,points:0};
  for(const m of matches) {
    const [a,b]=m.homeId===id?[m.homeGoals,m.awayGoals]:[m.awayGoals,m.homeGoals];
    record[a>b?'wins':a===b?'draws':'losses']++;
    record.goalsFor+=a;record.goalsAgainst+=b;
    if(m.stageId!=='HISTORICAL_FINAL') record.points+=leaguePoints(a,b,pointsForWin,bonusRule);
  }
  return record;
}

function fixtureCalendar(fixtures,ids) {
  const rounds=Map.groupBy(fixtures,fixture=>Number.parseInt(fixture.stage,10));
  return [...rounds].sort(([a],[b])=>a-b).map(([,fixtures])=>fixtures.map(fixture=>{
    const home=ids.get(fixture.home_team_id), away=ids.get(fixture.away_team_id);
    if(home===undefined||away===undefined) throw new Error('Historical fixture club is missing.');
    return [home,away];
  }));
}

export function historicalSchedule(league, teams, {playedOnly=false}={}) {
  return league.fixtures
    ? fixtureCalendar(league.fixtures.all(league.editionYear).filter(match=>!playedOnly||match.status!=='scheduled'),
      new Map(teams.map((team,index)=>[team.clubId,index])))
    : undefined;
}

const participatingClubs=fixtures=>new Set(fixtures.flatMap(match=>[match.home_team_id,match.away_team_id]));

function regionalDivisions(fixtures) {
  const neighbors=new Map([...participatingClubs(fixtures)].map(id=>[id,new Set()]));
  for(const {home_team_id:home,away_team_id:away} of fixtures) {
    neighbors.get(home).add(away);
    neighbors.get(away).add(home);
  }
  const divisions=[];
  while(neighbors.size) {
    const clubs=new Set([neighbors.keys().next().value]);
    for(const id of clubs) {
      for(const rival of neighbors.get(id)) clubs.add(rival);
      // Keep adjacency until the whole division has been visited.
    }
    for(const id of clubs) neighbors.delete(id);
    divisions.push(clubs);
  }
  return divisions;
}

export function createLeague(league, entrants, seed, preset, prior, planAt, engineVersion=tacticsEngineVersion, aiOpponentRange, aiLegTactics, aiTacticsSource) {
  const { archive, competition, teamCount, legs }=league;
  const random=rng(seed+'|season');
  const cfg=legacyLeagueConfig(engineConfig(competition,preset,undefined,league.editionYear,engineVersion),league);
  cfg.useLegacyChemistry=engineVersion<chemistryVersion;
  const historical=aiTacticsSource==='historical';
  const hasOriginalTactics=id=>Boolean(originalAiTactics(id,engineVersion>=leagueTacticsFallbackVersion));
  const adaptAi=engineVersion>=historicalCampaignTacticsVersion&&Boolean(aiLegTactics);
  const fixtureOptions=(historical||adaptAi) ? campaignFixtureOptions(aiLegTactics??'locked',{
    historical, aiFormation:adaptAi&&!historical, shortlist:adaptAi&&!historical,
  }) : undefined;
  const {pointsForWin=3,bonusRule}=league;
  const managers=Array.isArray(entrants)?entrants:[entrants];
  const occupied=new Set();
  const fixedClubs=!aiOpponentRange&&managers.length>1&&league.fixtures ? new Set(league.pool.map(squad=>squad.team_id)) : null;
  const assigned=managers.map(manager=>{
    if(fixedClubs&&(!fixedClubs.has(manager.clubId)||occupied.has(manager.clubId))) return undefined;
    occupied.add(manager.clubId);
    return manager.clubId;
  });
  const remaining=fixedClubs?shuffle(league.pool.filter(squad=>!occupied.has(squad.team_id)),random):[];
  const humans=managers.map((manager,index)=>{
    const clubId=assigned[index]??remaining.shift()?.team_id??manager.clubId;
    occupied.add(clubId);
    return {...manager,clubId,plan:{...manager.plan,matchesTogether:prior?.matchesTogether??0}};
  });
  if(historical&&!prior&&!aiOpponentRange&&league.fixtures&&league.pool.some(squad=>
    !occupied.has(squad.team_id)&&!hasOriginalTactics(squad.squad_id)))
    throw new OriginalTacticsUnavailable('This league season has clubs without historical tactics. Choose another season or a custom AI opponent range.');
  const clubs=prior
    ? prior.clubs.map(({id,matchesTogether})=>{
      const squad=archive.byId.get(id);
      if(!squad) throw new Error('A club in the previous season is no longer in the catalog.');
      const team=historicalClubTeam(archive,squad,{legacyTactics:cfg.legacyTactics});
      team.plan.matchesTogether=matchesTogether;
      return team;
    })
    : aiOpponentRange
      ? opponents(archive,teamCount-humans.length,occupied,random,
        opponentRangePool(archive,aiOpponentRange).filter(squad=>!historical||hasOriginalTactics(squad.squad_id)),
        {custom:true,makeOpponent:historicalClubTeam,legacyTactics:cfg.legacyTactics})
      : league.historical||league.inProgress
      ? league.pool.filter(squad=>!occupied.has(squad.team_id)).map(squad=>historicalClubTeam(archive,squad,{legacyTactics:cfg.legacyTactics}))
      : opponents(archive,teamCount-humans.length,occupied,random,
        historical?(league.pool??archive.squads.filter(completed)).filter(squad=>hasOriginalTactics(squad.squad_id)):league.pool,
        {custom:historical,legacyTactics:cfg.legacyTactics});
  if(historical&&clubs.some(club=>!hasOriginalTactics(club.id)))
    throw new OriginalTacticsUnavailable('This league season has clubs without historical tactics. Choose another season or a custom AI opponent range.');
  if(historical&&humans.length+clubs.length<2)
    throw new OriginalTacticsUnavailable('The selected range has too few opponents with historical tactics. Choose a wider range.');
  if(!league.pool&&!fixtureOptions) for(const club of clubs) {
    club.plan=aiTactics(club.plan,club.plan,competition,{cfg,blind:true,rng:random});
    club.tacticsSource='Season tactics';
  }
  const teams=[...humans,...clubs.map(team=>fixtureOptions?{...team,isAi:true}:team)], rows=new Map(teams.map(team=>[team.id,blank(team)]));
  if(teams.length<2) throw new OpponentPoolError('The AI opponent range contains no eligible rival clubs. Choose a wider range.');
  const rounds=[];
  const ids=new Map(teams.map((team,index)=>[team.clubId,index]));
  const clubId=new Map(teams.map(team=>[team.id,team.clubId]));
  const tier=new Map();
  const fixtures=aiOpponentRange?undefined:league.fixtures?.all(league.editionYear);
  const multiStage=fixtures&&['groups_final','regional_championship','split'].includes(league.format);
  const first=multiStage ? fixtures.filter(match=>match.phase==='league'||match.phase.startsWith('group_')) : fixtures;
  let tablePhaseStart=0;
  const rank=(final=false)=>{
    const ordered=[...rows.values()];
    const abridged=final&&league.scheduledMatches>league.matches&&league.editionYear===2020;
    const goalAverage=league.historical&&((competition==='premierLeague'&&league.editionYear<=1976)||
      (competition==='bundesliga'&&league.editionYear<=1969));
    const points=row=>abridged?row.points/Math.max(1,row.played):row.points;
    const useHeadToHead=final&&(['laLiga','serieA'].includes(competition)||abridged);
    const h2h=new Map();
    if(useHeadToHead) {
      for(const group of Map.groupBy(ordered,points).values()) {
        if(group.length<2) continue;
        const peers=new Map(group.map(row=>[row.squadId,{points:0,difference:0}]));
        for(const match of rounds.slice(tablePhaseStart).flatMap(round=>round.matches)) {
          const home=peers.get(match.homeId),away=peers.get(match.awayId);
          if(!home||!away) continue;
          const margin=match.homeGoals-match.awayGoals;
          home.points+=margin>0?pointsForWin:Number(margin===0);
          away.points+=margin<0?pointsForWin:Number(margin===0);
          home.difference+=margin;
          away.difference-=margin;
        }
        for(const [id,row] of peers) h2h.set(id,row);
      }
    }
    return ordered.sort((a,b)=>(tier.get(a.squadId)??0)-(tier.get(b.squadId)??0)||points(b)-points(a)||
      ((h2h.get(b.squadId)?.points??0)-(h2h.get(a.squadId)?.points??0))||
      ((h2h.get(b.squadId)?.difference??0)-(h2h.get(a.squadId)?.difference??0))||
      (goalAverage?(b.gf/Math.max(1,b.gf-b.goalDifference))-(a.gf/Math.max(1,a.gf-a.goalDifference)):0)||
      compareAxes(a,b,['goalDifference','gf'])||a.teamName.localeCompare(b.teamName)||a.squadId.localeCompare(b.squadId))
      .map((row,i)=>({...row,rank:i+1}));
  };

  let matchNumber=0;
  const stageLabel=[league.name,league.edition].filter(Boolean).join(' · ');
  function play(plans,schedule,label,stageSeed) {
    const offset=rounds.length;
    const tacticsAt=planAt?((index,round)=>planAt(teams[index].id,offset+round)):undefined;
    const prepareFixture=fixtureOptions?((h,a,homePlan,awayPlan,round)=>{
      const home={...teams[h],plan:homePlan}, away={...teams[a],plan:awayPlan};
      return fixturePlans(home,away,{competition,cfg,seed:stageSeed+'|'+round+'|'+h+'|'+a,...fixtureOptions(home,away)});
    }):undefined;
    const outcome=simulateLeague(plans,{competition,legs,seed:stageSeed,cfg,schedule,tacticsAt,prepareFixture,recordLiveStats:true});
    for(const [day,fixtures] of Map.groupBy(outcome.fixtures,fixture=>fixture.round)) {
      const roundLabel=label+' '+day;
      const matches=fixtures.map(fixture=>{
        const home=teams[fixture.home],away=teams[fixture.away];
        const shown=fixture.plans??[{...home,plan:{...home.plan,...tacticsAt?.(fixture.home,day-1)}},
          {...away,plan:{...away.plan,...tacticsAt?.(fixture.away,day-1)}}];
        const match={...replay(...shown,'league-'+ ++matchNumber,fixture,fixture.ratings,cfg),stageId:'LEAGUE',
          stageLabel,roundLabel,winnerId:fixture.score[0]>fixture.score[1]?home.id:fixture.score[0]<fixture.score[1]?away.id:null};
        addResult(rows.get(home.id),match,true,pointsForWin,bonusRule);
        addResult(rows.get(away.id),match,false,pointsForWin,bonusRule);
        return match;
      });
      rounds.push({label:roundLabel,matches,phase:'league_phase',table:rank()});
    }
    return outcome.teams;
  }

  let plans=play(teams.map(team=>team.plan),first&&fixtureCalendar(first,ids),'Matchday',seed);
  if(multiStage) {
    const order=rank(true);
    if(league.format==='groups_final') {
      const finalists=['group_a','group_b'].map(phase=>{
        const group=participatingClubs(first.filter(match=>match.phase===phase));
        const index=ids.get(clubId.get(order.find(row=>group.has(clubId.get(row.squadId))).squadId));
        return {...teams[index],plan:{...plans[index],...planAt?.(teams[index].id,rounds.length)},index};
      });
      const match={...simulateMatch(...finalists,{id:'league-final',seed,competition,cfg,neutral:true,decisive:true,
        recordLiveStats:true,...fixtureOptions?.(...finalists)}),
        stageId:'HISTORICAL_FINAL',stageLabel,roundLabel:'Championship final',neutral:true};
      for(const team of finalists) {
        tier.set(team.id,team.id===match.winnerId?-2:-1);
        plans[team.index].matchesTogether++;
      }
      rounds.push({label:'Championship final',matches:[match],phase:'knockout_stage'});
    } else {
      const postseason=fixtures.filter(match=>!first.includes(match));
      const commitments=new Map();
      const seedGroup=(historical,qualified,priority,resetTable)=>{
        [...historical].sort().forEach((id,i)=>{
          const {squadId}=qualified[i];
          commitments.set(id,ids.get(clubId.get(squadId)));
          tier.set(squadId,priority);
          if(resetTable) rows.set(squadId,blank(teams[ids.get(clubId.get(squadId))]));
        });
      };
      if(league.format==='split') {
        let offset=0, priority=0;
        for(const phase of ['split_a','split_b','split_c']) {
          const group=participatingClubs(postseason.filter(match=>match.phase===phase));
          seedGroup(group,order.slice(offset,offset+group.size),priority++,false);
          offset+=group.size;
        }
      } else {
        tablePhaseStart=rounds.length;
        const historicFinalists=participatingClubs(postseason);
        for(const division of regionalDivisions(first)) {
          const group=new Set([...division].filter(id=>historicFinalists.has(id)));
          const qualified=order.filter(row=>division.has(clubId.get(row.squadId))).slice(0,group.size);
          seedGroup(group,qualified,-1,true);
        }
      }
      const label=league.format==='split'?'Split round':'Championship round';
      plans=play(plans,fixtureCalendar(postseason,commitments),label,seed+'|championship');
    }
  }
  const table=rank(true);
  rounds.at(-1).table=table;
  return {competition:'ucl',start:'full',rounds,ties:[],championId:table[0].squadId,table,engineVersion,preset,
    season:{id:league.id,name:league.competitionName??league.name,editionYear:league.editionYear,edition:league.edition,pointsForWin,bonusRule,matchesTogether:plans[0].matchesTogether,
      managerMatchesTogether:Object.fromEntries(humans.map((team,i)=>[team.id,plans[i].matchesTogether])),
      clubs:clubs.map((club,i)=>({id:club.id,matchesTogether:plans[i+humans.length].matchesTogether}))},
    teams:teams.map(({plan,canAdapt,...summary})=>summary)};
}
