import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Archive } from '../src/db/catalog.mjs';
import { createTournament, leagueSchedule, roomCapacity, validStart } from '../src/game/tournament.mjs';
import { opponents, rng, simulateMatch, telemetry } from '../src/game/simulation.mjs';
import { chemistryMeter, pairChemistry, teamChemistry } from '../src/game/engine/football-engine.mjs';
import { engineCard, engineConfig, engineTeam, formations, prepareHistories } from '../src/game/engine/adapter.mjs';
import { FORMATIONS } from '../../frontend/src/config/brand.ts';

test('formations contain eleven distinct slots and one keeper',()=>{
  for(const f of Object.values(FORMATIONS)) {
    assert.equal(f.slots.length,11);
    assert.equal(new Set(f.slots.map(s=>s.slotIndex)).size,11);
    assert.equal(f.slots.filter(s=>s.line==='GK').length,1);
  }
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
    const messi = team.players[10];
    assert.ok(pairChemistry(messi,team.players[7],{cfg}).seasons > pairChemistry(messi,team.players[8],{cfg}).seasons);
    const observed = telemetry(world,slots,setup);
    assert.equal(observed.activeEdges.length,55);
    assert.ok(observed.chemistryScore>=88&&observed.chemistryScore<=92);
    assert.ok(observed.chemistryBonus>2.5&&observed.chemistryBonus<4);
    const strangers = {...team,players:team.players.map(player=>({...player,history:[]}))};
    assert.ok(observed.chemistryScore - chemistryMeter(teamChemistry(strangers,{cfg}).score,cfg.chem.neutral)>=20);
    const outOfPosition = {...team,players:[messi,...team.players.slice(1,10),team.players[0]]};
    assert.ok(teamChemistry(outOfPosition,{cfg}).score < teamChemistry(team,{cfg}).score);
    const match = simulateMatch({id:'a',name:'Argentina',plan:team},{id:'b',name:'Mixed XI',plan:strangers},
      {id:'comparison',seed:'chemistry-meter',competition:'worldCup',cfg});
    assert.equal(match.metrics.home.chemistry,observed.chemistryScore);
    assert.equal(chemistryMeter(cfg.chem.neutral,cfg.chem.neutral),50);
    assert.equal(chemistryMeter(84.99,cfg.chem.neutral),99);
    assert.equal(chemistryMeter(85,cfg.chem.neutral),100);
  } finally {
    for(const archive of archives) archive.db.close();
  }
});
