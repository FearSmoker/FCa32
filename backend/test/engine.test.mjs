import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Archive } from '../src/db/catalog.mjs';
import { loadLeagues } from '../src/db/leagues.mjs';
import { createLeague, createTournament, leagueSchedule, roomCapacity, validStart } from '../src/game/tournament.mjs';
import { opponents, rng, simulateMatch, telemetry } from '../src/game/simulation.mjs';
import { attributeFitVersion, createMatch, cupReplayCalibrationVersion, expandedTacticsVersion, gegenpressRebalanceVersion, internationalCupCalibrationVersion, tacticsEngineVersion, uclPlaystyleCalibrationVersion, FORMATION_LIST, PLAYSTYLES, PLAYSTYLE_LIST, chemistryMeter, expectedGoals, lineupChemistry, pairChemistry, shapeMatch, styleEdge, styleFitParts,
  teamChemistry, teamRatings } from '../src/game/engine/football-engine.mjs';
import { appPlaystyle, engineCard, engineConfig, engineTeam, formations, prepareHistories } from '../src/game/engine/adapter.mjs';
import { historicalTacticsLookup, originalAiTactics, OriginalTacticsUnavailable } from '../src/game/engine/historical-ai-tactics.mjs';
import { FORMATIONS } from '../../frontend/src/config/brand.ts';
import { calculateChemistry } from '../../frontend/src/config/chemistry.ts';
import { describeDraftChemistry } from '../../frontend/src/config/chemistryDisplay.ts';

test('live stats are cumulative and recording them preserves the match result',()=>{
  const team=name=>({
    name, formation:'4-3-3', mindset:'balanced', playstyle:'adaptiveMidBlock',
    players:FORMATIONS['4-3-3'].slots.map(({role},i)=>({
      id:name+i,pid:name+i,name:name+i,ovr:84,
      pos:[role==='DM'?'CDM':role==='AM'?'CAM':role],
    })),
  });
  const home=team('Home'),away=team('Away'),opts={seed:'broadcast-stats'};
  const original=createMatch(home,away,opts).playTo(120);
  const match=createMatch(home,away,{...opts,recordLiveStats:true});
  const half=match.playTo(45);
  const {liveStats,...full}=match.playTo(120);
  assert.deepEqual(full,original);
  assert.equal(half.liveStats.length,46);
  assert.equal(liveStats.length,121);
  assert.deepEqual(liveStats.slice(0,46),half.liveStats);
  assert.deepEqual(liveStats[0],[50,0,0,0,0,0,0]);
  assert.deepEqual(liveStats[120],[Math.round(full.possession*100),...full.shots,...full.shotsOnTarget,
    ...full.xg.map(value=>Math.round(value*100)/100)]);
  for(let i=1;i<liveStats.length;i++) {
    const [possession, homeShots, awayShots, homeOnTarget, awayOnTarget]=liveStats[i];
    assert.ok(possession>=29&&possession<=71);
    assert.ok(homeOnTarget<=homeShots&&awayOnTarget<=awayShots);
    assert.ok(liveStats[i].slice(1).every((value,column)=>value>=liveStats[i-1][column+1]));
  }
});

test('formations contain eleven distinct slots and one keeper',()=>{
  for(const f of Object.values(FORMATIONS)) {
    assert.equal(f.slots.length,11);
    assert.equal(new Set(f.slots.map(s=>s.slotIndex)).size,11);
    assert.equal(f.slots.filter(s=>s.line==='GK').length,1);
  }
});

test('historical cup calibration applies to new Realistic campaigns and preserves earlier replays',()=>{
  for(const competition of ['ucl','worldCup']) {
    const current=engineConfig(competition);
    const earlier=engineConfig(competition,'realistic',undefined,undefined,expandedTacticsVersion);
    assert.ok(current.competition.goals>earlier.competition.goals);
    assert.equal(current.formations,earlier.formations);
    assert.equal(Object.keys(earlier.formations).length,29);
    for(const preset of ['skillful','arcade','mastermind'])
      assert.deepEqual(engineConfig(competition,preset,undefined,undefined,uclPlaystyleCalibrationVersion),
        engineConfig(competition,preset,undefined,undefined,expandedTacticsVersion));
  }
  for(const competition of ['premierLeague','archiveLeague','euro','copaAmerica'])
    assert.deepEqual(engineConfig(competition,'realistic',undefined,2026,uclPlaystyleCalibrationVersion),
      engineConfig(competition,'realistic',undefined,2026,expandedTacticsVersion));
  assert.equal(engineConfig('euro').competition.goals,1.01);
  assert.equal(engineConfig('euro').match.tied,0.94);
  assert.equal(engineConfig('euro','realistic',undefined,undefined,internationalCupCalibrationVersion).match.tied,0.77);
  assert.equal(engineConfig('copaAmerica','realistic',undefined,1956).competition.goals,1.07);
  assert.equal(engineConfig('copaAmerica','realistic',undefined,1956,internationalCupCalibrationVersion).competition.goals,1.16);
  assert.equal(engineConfig('copaAmerica','realistic',undefined,2024).competition.goals,0.99);
  assert.equal(engineConfig('copaAmerica','arcade',undefined,1956).competition,undefined);
});

test('EURO and Copa América catalogs retain verified player stats and formation evidence',()=>{
  const euro=new Archive('euro'),copa=new Archive('copa');
  try {
    for(const archive of [euro,copa]) {
      assert.equal(archive.db.prepare('PRAGMA quick_check').get().quick_check,'ok');
      assert.equal(archive.db.prepare(`SELECT count(*) count FROM (
        SELECT squad_id,player_id FROM game_draft_cards GROUP BY squad_id,player_id HAVING count(*)>1)`).get().count,0);
      assert.equal(archive.db.prepare(`SELECT count(*) count FROM appearances
        WHERE interval_end<interval_start OR duration_seconds<0 OR duration_seconds>7200`).get().count,0);
      assert.equal(archive.db.prepare(`SELECT count(*) count FROM game_draft_cards
        WHERE starts>appearances OR minutes_played>120*appearances OR ovr<tier_min OR ovr>tier_max`).get().count,0);
    }
    const portugal=euro.roster(euro.byId.get('euro/2024/nat:POR'));
    const ronaldo=portugal.find(card=>card.player_name==='Cristiano Ronaldo');
    assert.deepEqual([ronaldo.appearances,ronaldo.starts,ronaldo.minutes_played,ronaldo.goals],[5,5,486,0]);
    assert.equal(ronaldo.historical_stat_coverage.minutes,1);
    assert.ok(ronaldo.ovr>=86);
    const russia=euro.roster(euro.byId.get('euro/2016/nat:RUS'));
    const smolov=russia.filter(card=>card.player_name.endsWith(' Smolov'));
    assert.equal(smolov.length,1);
    assert.deepEqual([smolov[0].date_of_birth,smolov[0].starts],['1990-02-09',3]);
    const argentina=copa.byId.get('copa/2024/nat:ARG');
    const messi=copa.roster(argentina).find(card=>card.player_name==='Lionel Messi');
    assert.deepEqual([messi.appearances,messi.goals],[5,1]);
    assert.ok(copa.tactics(argentina).formation_matches>=5);
    const colombia=copa.roster(copa.byId.get('copa/1997/nat:COL'));
    const mosquera=colombia.find(card=>card.player_name==='Francisco Mosquera');
    assert.equal(mosquera.position,'DF');
    assert.deepEqual(mosquera.positions,['LB','LWB']);
    assert.equal(mosquera.position_is_estimated,false);
    assert.match(mosquera.position_evidence,/revista-conmebol_049\.pdf#page=36$/);
    assert.equal(copa.db.prepare(`SELECT count(*) count FROM matches
      WHERE edition_year=2024 AND stage<>'final' AND nominal_duration>90`).get().count,0);
  } finally {
    euro.db.close();
    copa.db.close();
  }
});

test('UCL Gegenpressing rewards fit while direct counters can still bypass it',()=>{
  const cfg=engineConfig('ucl');
  const earlier=engineConfig('ucl','realistic',undefined,undefined,cupReplayCalibrationVersion);
  const ratings={attack:83,midfield:83,defence:83};
  const side=(playstyle,styleFit)=>({
    team:{playstyle,mindset:PLAYSTYLES[playstyle].mindset},ratings:{...ratings,styleFit},
  });
  const balanced=side('adaptiveMidBlock',0.5), direct=side('longBallCounter',0.5);
  const fitPress=side('gegenpress',0.9), weakPress=side('gegenpress',0.1);
  const base=expectedGoals(balanced,fitPress,{cfg:earlier});
  const wellDrilled=expectedGoals(balanced,fitPress,{cfg});
  assert.ok(wellDrilled<expectedGoals(balanced,weakPress,{cfg}));
  assert.ok(wellDrilled>base*0.65);
  const protection=(opponent)=>expectedGoals(opponent,fitPress,{cfg})/expectedGoals(opponent,fitPress,{cfg:earlier});
  assert.ok(protection(direct)>protection(balanced));
  assert.equal(expectedGoals(side('tikiTaka',0.75),balanced,{cfg}),
    expectedGoals(side('tikiTaka',0.75),balanced,{cfg:earlier}));
  assert.deepEqual(engineConfig('worldCup','realistic',undefined,undefined,uclPlaystyleCalibrationVersion),
    engineConfig('worldCup','realistic',undefined,undefined,cupReplayCalibrationVersion));
});

test('the Gegenpressing rebalance applies only to new Realistic UCL campaigns',()=>{
  const configAt = (version, competition, preset) => engineConfig(competition,preset,undefined,undefined,version);
  const previous = configAt(attributeFitVersion,'ucl');
  const current = configAt(gegenpressRebalanceVersion,'ucl');
  const { gegenpress: oldPress, ...oldStyles } = previous.playstyleCalibration;
  const { gegenpress: newPress, ...newStyles } = current.playstyleCalibration;
  assert.equal(oldPress.attackRateWhenDominant,0.71);
  assert.equal(oldPress.tempoWhenLevel,1.83);
  assert.ok(newPress.attackRateWhenDominant<oldPress.attackRateWhenDominant);
  assert.ok(newPress.tempoWhenLevel>oldPress.tempoWhenLevel);
  assert.deepEqual(newStyles,oldStyles);
  assert.deepEqual(configAt(gegenpressRebalanceVersion,'worldCup'),configAt(attributeFitVersion,'worldCup'));
  assert.deepEqual(configAt(gegenpressRebalanceVersion,'ucl','skillful'),configAt(attributeFitVersion,'ucl','skillful'));
});

test('style fit rewards the right attributes in the assigned positions at the same OVR',()=>{
  const cfg = engineConfig('ucl');
  const prior = engineConfig('ucl','realistic',undefined,undefined,uclPlaystyleCalibrationVersion);
  function team(formation,playstyle) {
    const players=cfg.formations[formation].map(({pos},i)=>({id:String(i),pid:String(i),ovr:82,pos:[pos]}));
    return {formation,players,playstyle,mindset:PLAYSTYLES[playstyle].mindset};
  }
  function fit(xi,positions,attributes) {
    const players=xi.players.map((player,i)=>positions.includes(cfg.formations[xi.formation][i].pos)
      ? {...player,...attributes} : player);
    return styleFitParts({...xi,players},cfg);
  }
  const counter=team('4-4-2','longBallCounter');
  assert.ok(fit(counter,['ST'],{pace:97}).total>fit(counter,['ST'],{pace:71}).total);
  assert.equal(fit(counter,['CB'],{pace:97}).attributes,0);
  const possession=team('4-3-3','tikiTaka');
  assert.ok(fit(possession,['CM','CDM','CAM'],{passing:96}).total>fit(possession,['CM','CDM','CAM'],{passing:70}).total);
  assert.equal(fit(possession,['CB'],{passing:96}).attributes,0);
  for(const [formation,positions] of [['4-3-3',['ST']],['4-6-0',['CAM']]]) {
    const falseNine=team(formation,'falseNineBuildUp');
    assert.ok(fit(falseNine,positions,{passing:95,dribbling:95}).total>fit(falseNine,positions,{passing:65,dribbling:65}).total);
  }
  assert.equal(styleFitParts(possession,cfg).total,styleFitParts(possession,prior).total);
});

test('every formation and playstyle rates and produces bounded, reciprocal tactical matchups',()=>{
  const cfg=engineConfig('ucl');
  assert.equal(FORMATION_LIST.length,29);
  assert.equal(PLAYSTYLE_LIST.length,38);
  for(const formation of FORMATION_LIST) {
    const players=cfg.formations[formation].map(({pos},i)=>({id:String(i),pid:String(i),name:'Player '+i,ovr:84,pos:[pos]}));
    const balanced={formation,players,mindset:'balanced',playstyle:'adaptiveMidBlock'};
    const opponent={team:balanced,ratings:teamRatings(balanced,'ucl',{cfg})};
    for(const playstyle of PLAYSTYLE_LIST) {
      const team={...balanced,playstyle,mindset:PLAYSTYLES[playstyle].mindset};
      const ratings=teamRatings(team,'ucl',{cfg});
      assert.ok(Number.isFinite(ratings.overall));
      const xg=expectedGoals({team,ratings},opponent,{cfg});
      assert.ok(xg>.3&&xg<3,`${formation}/${playstyle}: ${xg}`);
    }
  }
  for(const playstyle of PLAYSTYLE_LIST) {
    const {good,poor}=PLAYSTYLES[playstyle].formations;
    const formation=good[0];
    const squad = value => ({formation,playstyle,mindset:PLAYSTYLES[playstyle].mindset,
      players:cfg.formations[formation].map(({pos},i)=>({pid:String(i),ovr:82,pos:[pos],
        pace:value,passing:value,shooting:value,dribbling:value,defending:value,physicality:value}))});
    const strong=styleFitParts(squad(90),cfg), weak=styleFitParts(squad(60),cfg);
    assert.ok(strong.attributes>weak.attributes,playstyle);
    assert.ok(strong.attributes>0 && weak.attributes<0,playstyle);
    assert.ok(shapeMatch(formation,playstyle,cfg)>0 && shapeMatch(poor[0],playstyle,cfg)<0,playstyle);
  }
  for(const first of PLAYSTYLE_LIST) for(const second of PLAYSTYLE_LIST) {
    const edge=styleEdge(first,second);
    assert.ok(Math.abs(edge)<=1&&edge+styleEdge(second,first)===0);
  }
  assert.ok(styleEdge('directLongBall','highPressing')>.4);
  assert.ok(styleEdge('highPressing','shortBuildUp')>.25);
  assert.ok(styleEdge('fluidAttacking','manMarkingSystem')>.15);
  assert.ok(styleEdge('wingPlay','pragmaticDefense')>.2);
  const legacy=engineConfig('ucl','realistic',undefined,undefined,4);
  assert.equal(Object.keys(legacy.formations).length,15);
  const strikerWidth=shape=>Math.abs(shape.filter(slot=>slot.pos==='ST').at(0).x-shape.filter(slot=>slot.pos==='ST').at(1).x);
  for(const id of ['4-2-2-2','4-3-1-2']) assert.ok(strikerWidth(cfg.formations[id])<strikerWidth(legacy.formations[id]));
});

test('formation cover and opposing specialists affect expected goals in the new tactics engine',()=>{
  const cfg=engineConfig('ucl');
  const prior=engineConfig('ucl','realistic',undefined,undefined,gegenpressRebalanceVersion);
  assert.ok(shapeMatch('5-4-1','shortBuildUp',cfg)<shapeMatch('5-4-1','shortBuildUp',prior));
  assert.ok(shapeMatch('4-3-1-2','shortBuildUp',cfg)>shapeMatch('4-3-1-2','shortBuildUp',prior));

  function side(playstyle,positions,attributes) {
    const formation='4-3-3';
    const players=cfg.formations[formation].map(({pos},i)=>({pid:String(i),ovr:83,pos:[pos],
      ...(positions.includes(pos) ? attributes : {})}));
    return {formation,playstyle,mindset:PLAYSTYLES[playstyle].mindset,players};
  }
  const neutralRatings={attack:83,midfield:83,defence:83,styleFit:.5};
  const opponent = team => ({team,ratings:{...neutralRatings,execution:teamRatings(team,'ucl',{cfg}).execution}});
  const tiki = passing => side('tikiTaka',['CDM','CM','CAM'],{passing,dribbling:passing});
  const wings = pace => side('wingPlay',['LW','RW'],{pace,dribbling:pace});
  const counters = shooting => side('longBallCounter',['ST'],{pace:96,shooting});
  const press = physicality => side('gegenpress',['LW','RW','ST','CM','CDM','CAM'],{pace:92,physicality});
  const xg = (a,b,config=cfg) => expectedGoals(opponent(a),opponent(b),{cfg:config});
  assert.ok(xg(tiki(95),wings(90))>xg(tiki(65),wings(90)));
  assert.ok(xg(wings(95),tiki(90))>xg(wings(65),tiki(90)));
  assert.ok(xg(press(95),tiki(90))>xg(press(65),tiki(90)));
  assert.ok(xg(press(90),tiki(95))<xg(press(90),tiki(65)));
  assert.ok(xg(counters(95),press(90))>xg(counters(65),press(90)));
  assert.equal(xg(wings(95),tiki(90),prior),xg(wings(65),tiki(90),prior));
  assert.ok(Object.values(teamRatings(press(95),'ucl',{cfg}).execution).every(value=>Math.abs(value)<=1));

  const specialist=wings(98);
  const misplaced={...specialist,players:specialist.players.map(card=>card.pos[0]==='LW' ? {...card,pos:['CB']} : card)};
  assert.ok(styleFitParts(specialist,cfg).attributes>styleFitParts(misplaced,cfg).attributes);
});

test('league calendar has eight opponents, four homes and two opponents from each pot',()=>{
  const teams=Array.from({length:36},(_,i)=>({id:i,pot:Math.floor(i/9),country:'country-'+i}));
  for(let n=0;n<16;n++) {
    const rounds=leagueSchedule(teams,rng('draw-'+n));
    assert.equal(rounds.length,8);
    for(const day of rounds) assert.equal(new Set(day.flat()).size,36);
    for(const t of teams) {
      const matches=rounds.flat().filter(m=>m.includes(t));
      assert.equal(new Set(matches.map(pair=>pair.find(x=>x!==t))).size,8);
      assert.equal(matches.filter(([a])=>a===t).length,4);
      for(let pot=0;pot<4;pot++) assert.equal(matches.filter(pair=>pair.find(x=>x!==t).pot===pot).length,2);
      for(const d of [0,6]) assert.notEqual(matches[d][0]===t,matches[d+1][0]===t);
    }
  }
});

test('FIFA Annex C covers all 495 qualifying combinations and only allowed opponents',()=>{
  const table=JSON.parse(readFileSync(new URL('../db/reference/worldcup-third-places.json',import.meta.url),'utf8'));
  assert.equal(Object.keys(table).length,495);
  const allowed=['CEFHI','EFGIJ','BEFIJ','ABCDF','AEHIJ','CDFGH','DEIJL','EHIJK'];
  for(const [qualified,slots] of Object.entries(table)) {
    assert.deepEqual([...slots].sort(),[...qualified]);
    for(const [i,opponent] of [...slots].entries()) assert.ok(allowed[i].includes(opponent),qualified+' '+slots);
  }
});
test('full and direct-start competitions use unique opponents, correct fixture counts and reproducible timelines',()=>{
  for(const code of ['ucl','worldcup']) {
    const archive=new Archive(code);
    const humans=opponents(archive,3,new Set(),rng('humans-'+code));
    const full=createTournament(archive,humans,'full','campaign-'+code);
    assert.deepEqual(full,createTournament(archive,humans,'full','campaign-'+code));
    const games=full.rounds.flatMap(day=>day.matches);
    assert.equal(games.length,code==='ucl'?189:104);
    assert.equal(new Set(full.teams.map(t=>t.clubId)).size,code==='ucl'?36:48);
    assert.ok(new Set(full.teams.map(t=>t.edition)).size>10);
    for(const match of games) {
      for(const side of ['home','away']) {
        const events=match.events.filter(e=>e.side===side&&['goal','penalty_goal'].includes(e.type));
        assert.equal(events.length,match[side+'Goals']);
      }
      assert.equal(match.metrics.home.possession+match.metrics.away.possession,100);
      assert.deepEqual([...match.events].sort((a,b)=>a.minute-b.minute),match.events);
      if(match.penalties) assert.notEqual(match.penalties.home,match.penalties.away);
    }
    const entries=[['R32',32,61,32],['R16',16,29,16],['QF',8,13,8],['SF',4,5,4],['FINAL',2,1,1]];
    if(code==='ucl') entries.push(['KO_PO',24,45,0]);
    else assert.equal(validStart(code,'KO_PO'),false);
    for(const [start,teams,uclGames,worldCupGames] of entries) {
      assert.equal(validStart(code,start),true);
      const campaign=createTournament(archive,humans.slice(0,roomCapacity(start)),start,`${start}-${code}`);
      assert.equal(campaign.teams.length,teams);
      assert.equal(campaign.rounds.flatMap(r=>r.matches).length,code==='ucl'?uclGames:worldCupGames);
      assert.equal(new Set(campaign.teams.map(team=>team.clubId)).size,teams);
    }
    archive.db.close();
  }
});

test('AI tactics follow the two-leg policy by team, with single matches unaffected',()=>{
  const ucl=new Archive('ucl'), worldcup=new Archive('worldcup');
  try {
    const run=(archive,start,policy)=>createTournament(archive,[],start,'ai-leg-policy',
      'realistic',undefined,10,policy);
    const plans=match=>Object.fromEntries(['home','away'].map(side=>[match[side+'Id'],{
      ...match[side+'Tactics'],mindset:match.pitch[side].mindset,playstyle:match.metrics[side].playstyle,
    }]).sort(([a],[b])=>a.localeCompare(b)));
    const legs=campaign=>campaign.ties.filter(tie=>tie.firstIndex!==tie.doneIndex).map(tie=>
      [campaign.rounds[tie.firstIndex].matches.find(m=>m.matchId===tie.tieId+'-1'),
       campaign.rounds[tie.doneIndex].matches.find(m=>m.matchId===tie.tieId+'-2')]);
    const locked=legs(run(ucl,'QF','locked'));
    assert.equal(locked.length,6);
    for(const [first,last] of locked) {
      assert.equal(first.homeId,last.awayId);
      assert.equal(first.awayId,last.homeId);
      assert.deepEqual(plans(first),plans(last));
    }
    const editable=legs(run(ucl,'QF','editable'));
    assert.ok(editable.some(([first,last])=>Object.entries(plans(first)).some(([id,plan])=>
      plans(last)[id].formation!==plan.formation)));
    assert.deepEqual(run(ucl,'FINAL','locked'),run(ucl,'FINAL'));
    assert.deepEqual(run(ucl,'FINAL','editable'),run(ucl,'FINAL'));
    assert.deepEqual(run(worldcup,'QF','locked'),run(worldcup,'QF'));
  } finally {
    ucl.db.close();
    worldcup.db.close();
  }
});

test('AI range constrains every cup or league opponent, including current seasons and smaller brackets',()=>{
  const ucl=new Archive('ucl'),worldcup=new Archive('worldcup');
  const league=loadLeagues(ucl).get('bundesliga');
  try {
    const [wcHuman]=opponents(worldcup,1,new Set(),rng('worldcup manager'));
    const tiny=createTournament(worldcup,[wcHuman],'full','early edition',undefined,undefined,undefined,undefined,{from:1930,to:1930});
    assert.equal(tiny.start,'QF');
    assert.equal(tiny.requestedStart,'full');
    assert.equal(tiny.teams.length,8);
    assert.ok(tiny.teams.filter(team=>team.id!==wcHuman.id).every(team=>worldcup.byId.get(team.id).edition_year===1930));
    const [clubHuman]=opponents(ucl,1,new Set(),rng('club manager'));
    for(const range of [{from:1975,to:1979},{from:2027,to:2027}]) {
      const cup=createTournament(ucl,[clubHuman],'QF','club opponents',undefined,undefined,undefined,'locked',range);
      assert.equal(cup.start,'QF');
      assert.equal(new Set(cup.teams.map(team=>team.clubId)).size,8);
      assert.ok(cup.teams.filter(team=>team.id!==clubHuman.id).every(team=>{
        const year=ucl.byId.get(team.id).edition_year;
        return year>=range.from&&year<=range.to;
      }));
    }
    const [leagueHuman]=opponents(league.archive,1,new Set(),rng('league manager'));
    const season=createLeague({...league,...league.editions.get(2027)},leagueHuman,'league opponents','realistic',
      undefined,undefined,undefined,{from:2005,to:2005});
    assert.equal(season.teams.length,18);
    assert.equal(season.rounds.length,34);
    assert.ok(season.teams.filter(team=>team.id!==leagueHuman.id).every(team=>league.archive.byId.get(team.id).edition_year===2005));
  } finally {
    for(const archive of [ucl,worldcup,league.archive]) archive.db.close();
  }
});

test('domestic historical tactics prefer league records and allow an exact squad UCL fallback',()=>{
  const lookup=historicalTacticsLookup({
    profiles:[[['4-3-3'],['wing_play']],[['4-4-2'],['long_ball_counter']]],
    squads:{'league/2027/club-a':0,'ucl/2027/club-a':1},
    leagueFallbacks:{'league/2027/club-a':1,'league/2027/club-b':1},
  });
  assert.deepEqual(lookup('league/2027/club-a'),{formations:['4-3-3'],playstyles:['wingPlay']});
  assert.deepEqual(lookup('league/2027/club-b'),{formations:['4-4-2'],playstyles:['longBallCounter'],leagueFallback:true});
  assert.equal(lookup('league/2027/club-b',false),undefined);
  assert.equal(lookup('league/2026/club-b'),undefined);
  assert.deepEqual(lookup('ucl/2027/club-a'),{formations:['4-4-2'],playstyles:['longBallCounter']});
});

test('historical AI uses exact squad profiles and preserves locked plans across cup and league rematches',()=>{
  const ucl=new Archive('ucl'), worldcup=new Archive('worldcup');
  const leagues=loadLeagues(ucl);
  const archives=[...new Set([ucl,worldcup,...Array.from(leagues.values(),league=>league.archive)])];
  prepareHistories(archives);
  try {
    assert.deepEqual(originalAiTactics('ucl/2027/uefa:50051').formations,['4-2-3-1','4-4-2']);
    assert.deepEqual(originalAiTactics('la-liga/2027/tm:418').formations,['4-2-3-1','4-3-3']);
    assert.ok(originalAiTactics('worldcup/1998/wc:T-87'));
    const plans=(campaign,{historical=true,locked=true}={})=>{
      const first=new Map();
      let rematches=0, changes=0;
      for(const match of campaign.rounds.flatMap(round=>round.matches)) for(const side of ['home','away']) {
        const id=match[side+'Id'];
        if(id==='manager') continue;
        const {formation,tacticsSource}=match[side+'Tactics'];
        const playstyle=match.metrics[side].playstyle;
        if(historical) {
          const profile=originalAiTactics(id);
          assert.ok(profile?.formations.includes(formation),id+' '+formation);
          assert.ok(profile.playstyles.some(style=>appPlaystyle[style]===playstyle),id+' '+playstyle);
          assert.equal(tacticsSource,profile.leagueFallback?'Historical UCL tactics fallback':'Historical tactics dataset');
        }
        const key=JSON.stringify([id,match[side==='home'?'awayId':'homeId']]);
        const plan=[formation,playstyle,match.pitch[side].mindset];
        if(first.has(key)) {
          rematches++;
          if(locked) assert.deepEqual(plan,first.get(key),key);
          else changes+=Number(JSON.stringify(first.get(key))!==JSON.stringify(plan));
        } else first.set(key,plan);
      }
      return {rematches,changes};
    };
    for(const archive of [ucl,worldcup]) {
      const world=archive===worldcup;
      const coverage=world?archive.squads.filter(squad=>squad.stage_reached!=='qualifying'):[];
      assert.ok(coverage.every(squad=>originalAiTactics(squad.squad_id)));
      const start=world?'full':'QF';
      const range=world?undefined:{from:2026,to:2026};
      const seed=world?'historical worldcup rematch 5':'historical AI test';
      const run=policy=>createTournament(archive,[],start,seed,'realistic',undefined,
        tacticsEngineVersion,policy,range,'historical');
      const frozen=run('locked');
      const counts=plans(frozen);
      assert.ok(counts.rematches>0,archive.code+' repeated opponent');
      assert.deepEqual(frozen,run('locked'));
      const flexible=plans(run('editable'),{locked:false});
      if(!world) assert.ok(flexible.changes>0);
    }
    const league=leagues.get('premier-league');
    const season={...league,...league.editions.get(2026)};
    const [base]=opponents(league.archive,1,new Set(),rng('league manager'),season.pool);
    const human={...base,id:'manager',isAi:false,canAdapt:false};
    const run=(policy,source,planAt)=>createLeague(season,[human],'historical league test','realistic',undefined,
      planAt,tacticsEngineVersion,undefined,policy,source);
    const frozen=run('locked','historical');
    assert.equal(frozen.rounds.length,38);
    assert.ok(plans(frozen).rematches>350);
    const edited=run('locked','historical',(id,round)=>id==='manager'&&round>=10 ? {mindset:'attacking',playstyle:'tikiTaka'} : undefined);
    assert.deepEqual(edited.rounds.slice(0,10),frozen.rounds.slice(0,10));
    assert.ok(plans(edited).rematches>350);
    assert.ok(plans(run('editable','historical'),{locked:false}).changes>0);
    assert.ok(plans(run('locked'),{historical:false}).rematches>350);
    assert.ok(plans(run('editable'),{historical:false,locked:false}).changes>0);
    const missing=leagues.get('bundesliga');
    assert.throws(()=>createLeague({...missing,...missing.editions.get(2027)},[],'missing records','realistic',undefined,
      undefined,tacticsEngineVersion,undefined,'locked','historical'),OriginalTacticsUnavailable);
  } finally {
    for(const archive of archives) archive.db.close();
  }
});

test('gold podium cards distinguish players who share a mononym',()=>{
  const archive=new Archive('ucl');
  const named=(team,year,name)=>archive.roster(archive.squads.find(s=>s.team_id===team&&s.edition_year===year)).find(c=>c.player_name===name);
  assert.equal(named('uefa:52747',2026,'Vitinha').legend,true);
  assert.equal(named('uefa:52748',2024,'Vitinha').legend,false);
  assert.equal(named('uefa:52919',2026,'Rodri').legend,true);
  archive.db.close();
});
test('both archives enforce career peaks and allow lower edition ratings',()=>{
  const listed = JSON.parse(readFileSync(new URL('../db/reference/competition_ratings.json', import.meta.url), 'utf8'));
  const peaks = {
    ucl: [
      ['Michel Platini', 1985, 93, 'ultra_legend', false],
      ['Johan Cruyff', 1972, 98, 'god', false],
      ['Marco van Basten', 1989, 95, 'ultra_legend', false],
      ['Zinédine Zidane', 2002, 96, 'god', false],
      ['Kylian Mbappé', 2017, 90, 'ultra_legend', true],
      ['Kylian Mbappé', 2026, 93, 'ultra_legend', true],
      ['Cristiano Ronaldo', 2018, 97, 'god', true],
      ['Mario Corso', 1965, 94, 'ultra_legend', false],
      ['Henrik Larsson', 2006, 88, 'hero', false],
      ['Paolo Maldini', 2007, 98, 'god', false],
      ['Petr Čech', 2012, 93, 'ultra_legend', false],
      ['Xavi Hernández', 2015, 92, 'god', false],
      ['Manuel Neuer', 2020, 96, 'god', true],
      ['Luka Modrić', 2022, 97, 'god', true],
    ],
    worldcup: [
      ['Diego Maradona', 1986, 99, 'god', false],
      ['Johan Cruyff', 1974, 95, 'ultra_legend', false],
      ['Marco van Basten', 1990, 86, 'standard', false],
      ['Cristiano Ronaldo', 2018, 94, 'ultra_legend', true],
      ['Zinedine Zidane', 1998, 97, 'god', false],
      ['Zinedine Zidane', 2002, 91, 'god', false],
      ['Kylian Mbappé', 2022, 97, 'god', true],
      ['Pelé', 1970, 99, 'god', false],
      ['Nílton Santos', 1962, 94, 'ultra_legend', false],
      ['Miroslav Klose', 2006, 96, 'god', false],
      ['Miroslav Klose', 2014, 94, 'god', false],
    ],
  };
  const ranges = { standard: [1,86], hero: [87,89], legend: [90,92], ultra_legend: [93,95], god: [96,99] };
  const floors = { standard: 1, hero: 85, legend: 90, ultra_legend: 90, god: 90 };
  for(const code of ['ucl','worldcup']) {
    const archive = new Archive(code);
    const { db } = archive;
    assert.equal(db.prepare('SELECT count(*) n FROM game_enriched_cards').get().n,
      db.prepare('SELECT count(*) n FROM game_draft_cards').get().n);
    assert.equal(db.prepare(`SELECT count(*) n FROM game_card_profiles
      WHERE game_ovr NOT BETWEEN tier_min AND tier_max OR json_array_length(positions)=0
      OR (rating_provisional=1 AND game_ovr>97)
      OR EXISTS(SELECT 1 FROM json_each(positions) WHERE value NOT IN
        ('GK','CB','LB','RB','LWB','RWB','DM','CM','AM','LM','RM','LW','RW','ST'))`).get().n,0);
    const marquinhosId=code==='worldcup'?'wc:P-76060':'uefa:250064064';
    for(const row of db.prepare(`SELECT tier, min(game_ovr) minimum,
      min(tier_max) lowestPeak, max(tier_max) highestPeak
      FROM game_card_profiles WHERE player_id<>? GROUP BY tier`).all(marquinhosId)) {
      const [low, high] = ranges[row.tier];
      assert.ok(row.minimum >= floors[row.tier], row.tier);
      assert.ok(row.lowestPeak >= low && row.highestPeak <= high, row.tier);
    }
    const lowerRatings = db.prepare(`SELECT DISTINCT game_ovr FROM game_card_profiles
      WHERE tier IN ('ultra_legend','god') AND game_ovr BETWEEN 90 AND 92 ORDER BY game_ovr`).all();
    assert.deepEqual(lowerRatings.map(row=>row.game_ovr),[90,91,92]);
    const archivePeaks = new Map(db.prepare(`SELECT player_id, max(game_ovr) peak,
      min(rating_provisional) provisional FROM game_card_profiles GROUP BY player_id`).all()
      .map(row => [row.player_id, row]));
    for(const [id, , name, peak, active] of listed[code]) {
      assert.equal(archivePeaks.get(id).peak, peak, `${code} ${name}`);
      if(active) assert.equal(archivePeaks.get(id).provisional, 1, `${code} ${name}`);
    }
    const findEdition = db.prepare(`SELECT card_id,ovr FROM game_enriched_cards
      WHERE player_name=? AND edition_year=?`);
    for(const [name, year, rating, tier, provisional] of peaks[code]) {
      const row = findEdition.get(name, year);
      const card = archive.findCard(row.card_id);
      assert.deepEqual([card.ovr, card.tier, card.rating_provisional], [rating, tier, provisional], `${name} ${year}`);
      assert.equal(card.archive_ovr, row.ovr);
    }
    if(code==='worldcup') {
      const editions=db.prepare(`SELECT edition_year,game_ovr,tier_min FROM game_enriched_cards
        WHERE player_name=? ORDER BY edition_year`);
      const messi = editions.all('Lionel Messi');
      assert.deepEqual(messi.map(row=>[row.edition_year,row.game_ovr]),
        [[2006,94],[2010,97],[2014,97],[2018,95],[2022,97],[2026,96]]);
      assert.ok(messi.every(row=>row.tier_min===94));
      assert.deepEqual(editions.all('Cristiano Ronaldo').map(row=>[row.edition_year,row.game_ovr]),
        [[2006,92],[2010,91],[2014,91],[2018,94],[2022,90],[2026,92]]);
      assert.deepEqual(JSON.parse(db.prepare(`SELECT positions FROM game_enriched_cards
        WHERE player_name='Franz Beckenbauer' AND edition_year=1970`).get().positions),['DM','CM']);
    }
    const marquinhos=db.prepare(`SELECT edition_year,game_ovr FROM game_card_profiles
      WHERE player_id=? ORDER BY edition_year`).all(marquinhosId);
    if(code==='ucl') {
      assert.deepEqual(marquinhos.filter(row=>row.game_ovr===90).map(row=>row.edition_year),[2025,2026]);
      assert.ok(marquinhos.every(row=>row.game_ovr===(row.edition_year===2025||row.edition_year===2026?90:89)));
    } else {
      assert.deepEqual(marquinhos.map(row=>[row.edition_year,row.game_ovr]),[[2018,86],[2022,90],[2026,89]]);
    }
    db.close();
  }
});
test('favoured sides win more often, underdogs can win, and mentality affects chance volume',()=>{
  const sample=(id,ovr,mindset,playstyle,matchesTogether=0)=>({
    id,name:id,ovr,tacticsSource:'manager',
    plan:{name:id,formation:'4-3-3',mindset,playstyle,matchesTogether,
      players:formations['4-3-3'].map(({pos},i)=>({id:id+'-'+i,pid:id+'-'+i,name:'Player '+i,ovr,pos:[pos]}))},
  });
  const a=sample('favourite',87,'balanced','adaptiveMidBlock'),b=sample('underdog',77,'balanced','adaptiveMidBlock');
  const deep=sample('deep',78,'ultraDefensive','ultraLowBlock'),high=sample('high',78,'ultraAttacking','highLine');
  const coordinated=sample('experienced',78,'balanced','adaptiveMidBlock',100);
  const unlinked=sample('new',78,'balanced','adaptiveMidBlock');
  let favourite=0,underdog=0,totalGoals=0,rareScores=0,deepChances=0,highChances=0,chemEdge=0;
  const games=1400;
  for(let i=0;i<games;i++) {
    const options={id:String(i),seed:'calibration',neutral:true};
    const m=simulateMatch(a,b,options);
    favourite+=Number(m.homeGoals>m.awayGoals);
    underdog+=Number(m.awayGoals>m.homeGoals);
    totalGoals+=m.homeGoals+m.awayGoals;
    rareScores+=Number(Math.max(m.homeGoals,m.awayGoals)>=8);
    const shape=simulateMatch(high,deep,options);
    deepChances+=shape.metrics.away.chances;
    highChances+=shape.metrics.home.chances;
    const together=simulateMatch(coordinated,unlinked,options);
    chemEdge+=together.homeGoals-together.awayGoals;
  }
  assert.ok(favourite/games>.54&&favourite/games<.85);
  assert.ok(underdog/games>.045&&underdog/games<.28);
  assert.ok(totalGoals/games>1.85&&totalGoals/games<3.5);
  assert.ok(rareScores/games<.005);
  assert.ok(highChances>deepChances*1.18);
  assert.ok(chemEdge>games*.04);
  console.log({favourite:favourite/games,underdog:underdog/games,goals:totalGoals/games,
    eightPlus:rareScores/games,deepChances:deepChances/games,highChances:highChances/games,chemistryGoalEdge:chemEdge/games});
});

test('the engine respects live pitch roles and joins verified club and national histories',()=>{
  assert.deepEqual(formations['4-3-3'].map(slot=>slot.pos),
    ['GK','LB','CB','CB','RB','CDM','CM','CAM','LW','ST','RW']);
  const archives=['worldcup','ucl'].map(code=>new Archive(code));
  try {
    prepareHistories(archives);
    const [world,ucl]=archives;
    const find=(archive,name,year)=>archive.roster(archive.squads.find(squad=>
      squad.edition_year===year&&squad.team_name===name.team)).find(card=>card.player_name===name.player);
    const worldMessi=engineCard(world,find(world,{team:'Argentina',player:'Lionel Messi'},2022));
    const uclMessi=engineCard(ucl,find(ucl,{team:'FC Barcelona',player:'Lionel Messi'},2015));
    assert.equal(worldMessi.pid,uclMessi.pid);
    assert.ok(worldMessi.history.some(item=>item.nat&&item.year===2022));
    assert.ok(worldMessi.history.some(item=>!item.nat&&item.year===2015));

    const arg = world.roster(world.squads.find(squad=>squad.team_name==='Argentina'&&squad.edition_year===2026));
    const names = ['Emiliano Martínez','Nicolás Tagliafico','Cristian Romero','Nicolás Otamendi',
      'Gonzalo Montiel','Enzo Fernández','Alexis Mac Allister','Rodrigo De Paul','Nico Gonzalez','Julián Álvarez','Lionel Messi'];
    const slots = FORMATIONS['4-3-3'].slots.map((slot,i)=>({...slot,card:arg.find(c=>c.player_name===names[i])}));
    assert.ok(slots.every(slot=>slot.card));
    const setup = {formation:'4-3-3',style:'balanced',playstyle:'mid_block'};
    const cfg = engineConfig('worldCup');
    const team = engineTeam(world,'Argentina',setup.formation,slots,setup.style,setup.playstyle);
    assert.equal(telemetry(world,[],setup).chemistryScore,20);
    assert.equal(telemetry(world,slots.slice(0,1),setup).chemistryScore,20);
    const differentEras = slots.map(slot=>({...slot,card:null}));
    differentEras[8].card=find(world,{team:'Brazil',player:'Pelé'},1958);
    differentEras[10].card=find(world,{team:'Brazil',player:'Neymar'},2022);
    const indirect=telemetry(world,differentEras,setup);
    assert.equal(indirect.chemistryBreakdown.scenario,'INDIRECT_ONLY');
    assert.equal(indirect.activeEdges.length,1);
    assert.ok(['nation','nationAndClub'].includes(indirect.activeEdges[0].tier));
    assert.equal(indirect.activeEdges[0].fromPlayerId,differentEras[8].card.player_id);
    const messi = team.players[10];
    assert.ok(pairChemistry(messi,team.players[7],{cfg}).seasons > pairChemistry(messi,team.players[8],{cfg}).seasons);
    const observed = telemetry(world,slots,setup);
    assert.equal(observed.activeEdges.length,55);
    assert.equal(observed.chemistryScore,98.9);
    assert.ok(observed.chemistryBonus>2.5&&observed.chemistryBonus<4);
    const differentOutfieldGkp = slots.map(slot => slot.card.position === 'GK' ? slot : {
      ...slot,card:{...slot.card,goalkeeping:slot.card.goalkeeping === 99 ? 1 : 99},
    });
    assert.deepEqual(telemetry(world,differentOutfieldGkp,setup),observed);
    const strangers = {...team,players:team.players.map(player=>({...player,history:[],squadHistory:[],chemistryNation:undefined}))};
    const ratings = plan=>teamRatings(plan,'worldCup',{cfg});
    assert.equal(ratings(strangers).historicalChemistry,20);
    assert.ok(ratings(team).parts.attack.chemistry>ratings(strangers).parts.attack.chemistry);
    assert.ok(ratings({...team,matchesTogether:38}).parts.attack.chemistry>ratings(team).parts.attack.chemistry);
    const outOfPosition = {...team,players:[messi,...team.players.slice(1,10),team.players[0]]};
    assert.ok(teamChemistry(outOfPosition,{cfg}).score < teamChemistry(team,{cfg}).score);
    assert.equal(ratings(outOfPosition).historicalChemistry,observed.chemistryScore);
    const match = simulateMatch({id:'a',name:'Argentina',plan:team},{id:'b',name:'Mixed XI',plan:strangers},
      {id:'comparison',seed:'chemistry-meter',competition:'worldCup',cfg});
    assert.equal(match.metrics.home.chemistry,observed.chemistryScore);
    assert.equal(match.metrics.away.chemistry,20);
    const oldMatch = simulateMatch({id:'a',name:'Argentina',plan:team},{id:'b',name:'Mixed XI',plan:strangers},
      {id:'comparison',seed:'chemistry-meter',competition:'worldCup',cfg:{...cfg,useLegacyChemistry:true}});
    assert.equal(oldMatch.metrics.home.chemistry,chemistryMeter(teamChemistry(team,{cfg}).score,cfg.chem.neutral));
    assert.equal(chemistryMeter(cfg.chem.neutral,cfg.chem.neutral),50);
    assert.equal(chemistryMeter(84.99,cfg.chem.neutral),99);
    assert.equal(chemistryMeter(85,cfg.chem.neutral),100);
  } finally {
    for(const archive of archives) archive.db.close();
  }
});

test('historical chemistry matches the supplied examples and uses eleven places during picks',()=>{
  const ids=Array.from({length:11},(_,i)=>'p'+i);
  const strangers=ids.map(playerId=>({playerId}));
  const countrymen=ids.map(playerId=>({playerId,nationality:'IN'}));
  const squad=(members,finishStage,wins,overrides)=>({
    squadId:'s1',teamId:'t1',competitionId:'c1',season:2025,finishStage,
    championStage:5,wins,matchesPlayed:7,members:members.map(playerId=>({playerId})),...overrides,
  });
  const score=(squads,team=strangers)=>calculateChemistry(team,squads).score;
  assert.equal(score([]),20);
  assert.equal(score([],countrymen),27.3);
  assert.equal(score([squad(ids.slice(0,6),0,0)]),61.4);
  assert.equal(score([squad(ids.slice(0,6),5,7)]),63.9);
  assert.equal(score([squad(ids.slice(0,6),5,7)],countrymen),66.8);
  assert.equal(score([squad(ids.slice(0,10),5,7)]),82.6);
  assert.equal(score([squad(ids,0,0)]),90);
  assert.equal(score([squad(ids,4,5)]),98.7);
  assert.equal(score([squad(ids,5,7)]),100);
  const pair=calculateChemistry(strangers.slice(0,2),[squad(ids,5,7)],{lineupSize:11,competitionId:'c1'});
  assert.equal(pair.scenario,'SCATTERED');
  assert.equal(pair.totalPairs,55);
  assert.equal(pair.linkedPairs,1);
  assert.equal(calculateChemistry(strangers,[squad(ids,5,7)],{competitionId:'c2'}).scenario,'ALL_CONNECTED');
  const differentClubSeasons=[squad([ids[0]],0,0),squad([ids[1]],0,0,{season:2026})];
  assert.ok(score(differentClubSeasons)>20);
  assert.equal(score(differentClubSeasons.map(item=>({...item,nationalTeam:true}))),20);
  const recorded=squad(ids,5,7);
  recorded.members.at(-1).appearances=0;
  assert.equal(calculateChemistry(strangers,[recorded]).scenario,'NEAR_FULL');
});

test('draft chemistry display adds distinct partial links without replacing teammate lines or altering the score',()=>{
  const team=['aa','bb','cc','dd','ee','ff','gg','hh'].map((playerId,index)=>({
    playerId,nationality:['BRA','BRA','DEU','FRA','PRT','PRT','ITA','ITA'][index],
  }));
  const squad=(teamId,season,...ids)=>({squadId:`${teamId}/${season}`,teamId,competitionId:'ucl',season,
    finishStage:2,championStage:5,members:ids.map(playerId=>({playerId}))});
  const result=calculateChemistry(team,[squad('club1',1970,'cc'),squad('club1',2000,'dd'),
    squad('club2',2002,'ee'),squad('club2',2007,'ff'),squad('club3',2000,'gg','hh')],{lineupSize:11});
  const slots=team.map(({playerId},slotIndex)=>({slotIndex,card:{player_id:`archive/${playerId}`}}));
  const full={fromSlotIndex:7,toSlotIndex:6,fromPlayerId:'archive/hh',toPlayerId:'archive/gg',sharedMatches:3,tier:'edition'};
  const {activeEdges,chemistryBreakdown}=describeDraftChemistry(slots,[full],result,card=>card.player_id.slice(8));
  assert.deepEqual(activeEdges.map(({tier})=>tier),['nation','club','nationAndClub','edition']);
  assert.deepEqual(activeEdges.at(-1),full);
  assert.deepEqual(activeEdges[0],{fromSlotIndex:0,toSlotIndex:1,fromPlayerId:'archive/aa',toPlayerId:'archive/bb',sharedMatches:0,tier:'nation'});
  assert.deepEqual(chemistryBreakdown.partialPairs,{nationAndClub:1,nation:2,club:1});
  assert.equal(Number((chemistryBreakdown.base+chemistryBreakdown.squadBonus+chemistryBreakdown.partialBonus).toFixed(1)),result.score);
  assert.equal(describeDraftChemistry(slots,[],result,card=>card.player_id.slice(8)).activeEdges.at(-1).tier,'career');
});

test('opposing Bundesliga teams do not link Nico Schlotterbeck and Kevin De Bruyne',()=>{
  const worldcup=new Archive('worldcup'),ucl=new Archive('ucl');
  const leagues=loadLeagues(ucl);
  const archives=[...new Set([worldcup,ucl,...[...leagues.values()].map(league=>league.archive)])];
  try {
    prepareHistories(archives);
    const [nico,kevin]=['Germany','Belgium'].map((name,index)=>worldcup.roster(worldcup.squads.find(
      squad=>squad.team_name===name&&squad.edition_year===2022)).find(card=>
      card.player_name===['Nico Schlotterbeck','Kevin De Bruyne'][index]));
    const history=engineCard(worldcup,nico).squadHistory;
    assert.ok(history.some(squad=>squad.squadId==='bundesliga/2019/tm:60'));
    assert.ok(history.every(squad=>!['bundesliga/2019/tm:86','bundesliga/2019/tm:23826'].includes(squad.squadId)));
    const slots=FORMATIONS['4-3-3'].slots.map((slot,index)=>({...slot,card:index<2?[nico,kevin][index]:null}));
    const result=telemetry(worldcup,slots);
    assert.equal(result.chemistryScore,20);
    assert.deepEqual(result.activeEdges,[]);
  } finally {
    for(const archive of archives) archive.db.close();
  }
});

test('catalog chemistry distinguishes champions, early exits and in-progress seasons',()=>{
  const ucl=new Archive('ucl'), world=new Archive('worldcup');
  const leagues=loadLeagues(ucl);
  const archives=[...new Set([ucl,world,...Array.from(leagues.values(),league=>league.archive)])];
  try {
    prepareHistories(archives);
    const score=(archive,year,teamId)=>{
      const squad=archive.squads.find(s=>s.edition_year===year&&s.team_id===teamId);
      const players=archive.roster(squad).filter(card=>card.appearances>0).slice(0,11).map(card=>engineCard(archive,card));
      assert.equal(players.length,11,squad.squad_id);
      return lineupChemistry(players,archive.code);
    };
    assert.equal(score(world,2022,'wc:T-03'),100); // Argentina's shootout win
    assert.equal(score(world,2022,'wc:T-30'),98.7); // France
    assert.equal(score(world,1950,'wc:T-84'),100); // Uruguay's final group
    assert.equal(score(world,2022,'wc:T-12'),90); // Canada's group exit
    assert.equal(score(ucl,2005,'uefa:7889'),100); // Liverpool's shootout win
    assert.equal(score(ucl,1974,'uefa:50037'),100); // Bayern's final replay
    for(const archive of archives.filter(item=>item.clubTactics)) {
      const champion=archive.db.prepare('SELECT champion_id FROM editions WHERE edition_year=2025').get();
      assert.equal(score(archive,2025,champion.champion_id),100,archive.code);
      const leader=archive.db.prepare('SELECT team_id FROM edition_teams WHERE edition_year=2027 ORDER BY points DESC LIMIT 1').get();
      const ongoing=score(archive,2027,leader.team_id);
      assert.ok(ongoing>=90&&ongoing<92,archive.code+' '+ongoing);
      if (archive.code==='serie-a') assert.ok(score(archive,2005,'tm:506')<100); // Vacated title
    }
  } finally {
    for (const archive of archives) archive.db.close();
  }
});
