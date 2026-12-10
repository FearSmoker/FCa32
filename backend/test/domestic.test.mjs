import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Archive } from '../src/db/catalog.mjs';
import { loadLeagues, selectLeagueEdition } from '../src/db/leagues.mjs';
import { engineCard, engineConfig, prepareHistories } from '../src/game/engine/adapter.mjs';
import { sharedSeasons, teamRatings } from '../src/game/engine/football-engine.mjs';
import { createLeague, historicalSchedule, recordFor } from '../src/game/tournament.mjs';
import { historicalClubTeam } from '../src/game/historical-clubs.mjs';

test('domestic archive seasons, fixture integrity, transfer stints and verified co-play',t=>{
  const ucl=new Archive('ucl');
  const leagues=loadLeagues(ucl);
  const domestic=[...leagues.values()].filter(league=>league.editions);
  const archives=domestic.map(league=>league.archive);
  t.after(()=>{for(const archive of [ucl,...archives]) archive.db.close();});
  prepareHistories([ucl,...archives]);
  let fixtures=0, modernFixtures=0, cards=0;
  const expected={
    'premier-league':[1889,128,51470],'la-liga':[1929,96,27867],'ligue-1':[1933,89,30583],
    bundesliga:[1964,64,19328],'serie-a':[1930,96,29384],
  };
  const interrupted={
    'premier-league':[1916,1917,1918,1919,1940,1941,1942,1943,1944,1945,1946],
    'la-liga':[1937,1938,1939],'ligue-1':[1940,1941,1942,1943,1944,1945],bundesliga:[],'serie-a':[1944,1945],
  };
  for(const league of domestic) {
    const a=league.archive;
    assert.equal(Object.values(a.db.prepare('PRAGMA integrity_check').get())[0],'ok');
    assert.deepEqual(a.db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.ok(a.squads.filter(squad=>squad.edition_year>=2013).every(squad=>a.compatibility(squad).length>0),league.id);
    const contested=a.db.prepare(`SELECT count(*) n FROM (
      SELECT a.match_id,a.team_id,SUM(a.goals) goals,
        CASE WHEN a.team_id=m.home_team_id THEN m.played_home_goals ELSE m.played_away_goals END recorded
      FROM appearances a JOIN matches m USING(match_id) GROUP BY a.match_id,a.team_id HAVING goals>recorded
    )`).get().n;
    assert.equal(contested,0,league.id);
    assert.equal(a.db.prepare('SELECT count(*) n FROM game_card_profiles WHERE rating_provisional=1 AND game_ovr>97').get().n,0);
    for(const e of league.editions.values()) {
      const schedule=historicalSchedule(selectLeagueEdition(league,e.editionYear),e.pool.map(squad=>({clubId:squad.team_id})));
      const scheduledMatches=e.inProgress?e.scheduledMatches:e.matches;
      assert.equal(schedule.flat().length,scheduledMatches);
      if(e.format!=='split'&&e.format!=='regional_championship') {
        assert.equal(new Set(schedule.flat().map(pair=>pair.join('/'))).size,scheduledMatches,league.id+' '+e.edition);
      }
      if(!e.historical&&!e.inProgress) modernFixtures+=e.matches;
      fixtures+=e.matches;
    }
    const seasons=[...league.editions.values()];
    const current=seasons[0];
    assert.equal(current.edition,'2026/27');
    assert.equal(current.champion,null);
    assert.equal(current.inProgress,true);
    assert.ok(current.snapshot.resultsThrough>current.snapshot.lineupsThrough);
    assert.equal(current.pool.length,current.teamCount);
    assert.ok(current.pool.every(squad=>a.compatibility(squad).length>0));
    assert.deepEqual([seasons.at(-1).editionYear,seasons.length,seasons.reduce((n,season)=>n+season.matches,0)],expected[league.id]);
    const missing=Array.from({length:2027-seasons.at(-1).editionYear},(_,i)=>seasons.at(-1).editionYear+i)
      .filter(year=>!league.editions.has(year));
    assert.deepEqual(missing,interrupted[league.id]);
    cards+=a.stats.cardsCount;
  }
  assert.equal(fixtures,158632);
  assert.equal(modernFixtures,25241);
  assert.ok(cards>100000);
  const pl=leagues.get('premier-league').archive, es=leagues.get('la-liga').archive, it=leagues.get('serie-a').archive;
  const founding=leagues.get('premier-league').editions.get(1889);
  const preston=pl.roster(founding.pool.find(squad=>squad.team_name==='Preston North End'));
  assert.equal(preston.find(card=>card.player_name==='James Trainer').appearances,20);
  const stoke=founding.pool.find(squad=>squad.team_name==='Stoke City');
  assert.ok(!historicalClubTeam(pl,stoke).partialRoster);
  const ramsay=pl.roster(stoke).find(card=>card.player_name==='Bob Ramsay');
  assert.equal(ramsay.appearances,21);
  assert.deepEqual(ramsay.positions,['DM','CM']);
  assert.equal(pl.db.prepare("SELECT json_extract(rating_match_evidence,'$.raw_position') role FROM player_editions WHERE edition_year=1889 AND player_id=?")
    .get(ramsay.player_id).role,'HB');
  const real=es.findCard('la-liga/2018/tm:418/tm:8198');
  const juventus=it.findCard('serie-a/2019/tm:506/tm:8198');
  const cameo=it.findCard('serie-a/2022/tm:506/tm:8198');
  assert.deepEqual([real.appearances,real.goals,juventus.appearances,juventus.goals],[27,26,31,21]);
  assert.equal(cameo.appearances,1);
  assert.ok(cameo.ovr+10<juventus.ovr);
  assert.equal(engineCard(es,real).pid,engineCard(it,juventus).pid);
  const first=pl.findCard('premier-league/2018/tm:31/tm:80444');
  const second=es.findCard('la-liga/2018/tm:131/tm:80444');
  assert.deepEqual([first.appearances,first.goals,second.appearances,second.goals],[14,7,18,7]);
  const current=engineCard(pl,first);
  // Test zero overlap with a real first-team pair at the same club in a selected season.
  const nonOverlap=pl.db.prepare(`SELECT a.edition_year,a.team_id,a.player_id p,b.player_id q FROM player_editions a
    JOIN player_editions b USING(edition_year,team_id)
    LEFT JOIN edition_chemistry_links c ON c.edition_year=a.edition_year AND c.team_id=a.team_id
      AND c.player_a=a.player_id AND c.player_b=b.player_id
    WHERE a.edition_year=2018 AND a.player_id<b.player_id
      AND a.minutes_played>500 AND b.minutes_played>500 AND c.player_a IS NULL LIMIT 1`).get();
  assert.ok(nonOverlap);
  const pair=[nonOverlap.p,nonOverlap.q].map(pid=>engineCard(pl,pl.findCard(
    `premier-league/${nonOverlap.edition_year}/${nonOverlap.team_id}/${pid}`)));
  for(const player of pair) player.history=player.history.filter(entry=>entry.year===2018&&entry.domestic?.club===nonOverlap.team_id);
  assert.equal(sharedSeasons(...pair,engineConfig('premierLeague','realistic',undefined,2018)),0);
  assert.ok(current.history.some(entry=>entry.domestic?.club==='tm:31'));
  const meazza=it.roster(leagues.get('serie-a').editions.get(1930).pool.find(squad=>squad.team_name==='Inter Milan'))
    .find(card=>card.player_name.includes('Meazza'));
  assert.deepEqual([meazza.appearances,meazza.goals,meazza.historical_stat_coverage.goals],[33,31,1]);
  const spanish=leagues.get('la-liga').editions.get(2001);
  assert.equal(spanish.rosterEvidence,'lineups');
  assert.equal(spanish.matches,380);
  assert.ok(spanish.pool.every(squad=>squad.draft_cards>=11));
  const raul=es.roster(spanish.pool.find(squad=>squad.team_name==='Real Madrid')).find(card=>card.player_name==='Raúl');
  assert.deepEqual([raul.appearances,raul.goals,raul.historical_stat_coverage.goals],[36,24,1]);
  for(const year of [1998,1999,2000,2001]) {
    assert.equal(es.db.prepare("SELECT count(*) n FROM player_editions WHERE edition_year=? AND rating_source_player='Roy Makaay'").get(year).n,1);
  }
  const messi=es.db.prepare("SELECT edition_year,game_ovr FROM game_card_profiles WHERE player_id='tm:28003'");
  const messiRatings=new Map(messi.all().map(card=>[card.edition_year,card.game_ovr]));
  assert.equal(messiRatings.get(2012),97);
  assert.ok(messiRatings.get(2014)<messiRatings.get(2012));
  assert.ok(messiRatings.get(2020)<messiRatings.get(2012));
  const french=leagues.get('ligue-1');
  const openingFrench=french.editions.get(1933);
  for(const name of ['Olympique Lillois','Club Français']) {
    const club=historicalClubTeam(french.archive,openingFrench.pool.find(squad=>squad.team_name===name));
    assert.ok(club.plan.players.every(player=>!player.anonymous),name);
  }
  assert.equal(french.editions.get(1950).rosterEvidence,'lineups');
  const saintEtienne=french.editions.get(1957).pool.find(squad=>squad.team_name==='AS Saint-Etienne');
  const abbes=french.archive.roster(saintEtienne).find(card=>card.player_name==='Claude Abbes');
  assert.deepEqual(abbes.positions,['GK']);
  assert.equal(abbes.appearances,34);
  assert.equal(abbes.historical_stat_coverage.minutes,0);
  assert.match(abbes.rating_source_url,/^https:\/\/fr\.wikipedia\.org\/wiki\/Saison_1956-1957_/);
  assert.ok(historicalClubTeam(french.archive,saintEtienne).plan.players.some(player=>player.name==='Claude Abbes'));
  assert.equal(french.editions.get(1989).pointsForWin,3);
  assert.equal(french.archive.db.prepare(`SELECT count(DISTINCT a.match_id) fixtures FROM appearances a
    JOIN matches m USING(match_id) WHERE m.edition_year=1950`).get().fixtures,302);
});

test('historical league phases use their own scoring rules and simulated qualifiers',t=>{
  const ucl=new Archive('ucl'), leagues=loadLeagues(ucl);
  t.after(()=>{for(const archive of new Set([...leagues.values()].map(league=>league.archive))) archive.db.close();});
  for(const [id,year,games,played] of [
    ['premier-league',1889,132,22],['ligue-1',1933,181,18],['serie-a',1946,348,14],['la-liga',1987,396,44],
  ]) {
    const league=selectLeagueEdition(leagues.get(id),year);
    const manager=historicalClubTeam(league.archive,league.pool[0]);
    const result=createLeague(league,manager,'historical-format','realistic');
    const matches=result.rounds.flatMap(round=>round.matches);
    assert.equal(matches.length,games);
    assert.equal(result.season.pointsForWin,2);
    assert.equal(result.table[0].played,played);
    assert.ok(result.table.every(row=>row.points===row.won*2+row.drawn));
    if(year===1933) {
      assert.equal(matches.at(-1).winnerId,result.championId);
      assert.equal(matches.at(-1).neutral,true);
      assert.ok(matches.flatMap(match=>match.events).every(event=>!event.cardId?.includes('/role-')));
    }
  }
  const score={homeId:'home',awayId:'away',homeGoals:3,awayGoals:4};
  const france=leagues.get('ligue-1');
  assert.equal(recordFor([score],'home',2,france.editions.get(1974).bonusRule).points,1);
  assert.equal(recordFor([score],'home',2,france.editions.get(1975).bonusRule).points,0);
  assert.equal(recordFor([{...score,awayGoals:0}],'home',2,france.editions.get(1975).bonusRule).points,3);
  const german=selectLeagueEdition(leagues.get('bundesliga'),1972);
  const bayern=historicalClubTeam(german.archive,german.pool.find(squad=>squad.team_name.startsWith('Bayern')));
  assert.ok(!bayern.clubOnly);
  const cfg=engineConfig(german.competition,'realistic',undefined,1972);
  const improved={...bayern.plan,players:bayern.plan.players.map(card=>({...card,ovr:card.ovr+4}))};
  assert.ok(teamRatings(improved,german.competition,{cfg}).overall>teamRatings(bayern.plan,german.competition,{cfg}).overall);
});

test('every domestic edition uses its independent calibrated rates',()=>{
  const report=JSON.parse(readFileSync(new URL('../db/reference/league-era-calibration.json',import.meta.url),'utf8'));
  const editions=Object.entries(report);
  assert.equal(editions.length,5);
  for(const [competition,profile] of editions) {
    assert.equal(Object.keys(profile.editions).length,14);
    assert.ok(profile.drafts>=500);
    for(const [year,calibration] of Object.entries(profile.editions)) {
      const cfg=engineConfig(competition,'realistic',undefined,+year);
      assert.deepEqual(cfg.competition,calibration.competition);
      assert.equal(cfg.chem.neutral,profile.chemNeutral);
      assert.ok(calibration.holdout.games>=6*279);
    }
  }
  assert.notEqual(engineConfig('laLiga','realistic',undefined,2014).competition.goals,
    engineConfig('laLiga','realistic',undefined,2021).competition.goals);
});

test('older editions use their independently fitted league scoring profiles',()=>{
  const early=JSON.parse(readFileSync(new URL('../db/reference/early-league-calibration.json',import.meta.url),'utf8'));
  assert.equal(Object.values(early).reduce((n,editions)=>n+Object.keys(editions).length,0),403);
  for(const [competition,editions] of Object.entries(early)) {
    for(const [year,calibration] of Object.entries(editions)) {
      assert.deepEqual(engineConfig(competition,'realistic',undefined,+year).competition,calibration.competition);
      assert.equal(calibration.holdout.games,3*calibration.historical.games);
    }
  }
});
