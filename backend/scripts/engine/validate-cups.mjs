import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Archive } from '../../src/db/catalog.mjs';
import { loadLeagues } from '../../src/db/leagues.mjs';
import { appPlaystyle, engineCard, engineCompetition, engineConfig, engineTactics, prepareHistories } from '../../src/game/engine/adapter.mjs';
import { autoArrange, createMatch, PLAYSTYLES, PLAYSTYLE_LIST, positionPenalty, teamRatings } from '../../src/game/engine/football-engine.mjs';
import { historicalProfile } from '../../src/game/engine/historical-profiles.mjs';
import { rng } from '../../src/game/simulation.mjs';

const { values } = parseArgs({ options: {
  competition: { type: 'string' },
  repeats: { type: 'string', default: '12' },
  seed: { type: 'string', default: 'historical-cups' },
  'engine-version': { type: 'string' },
  candidates: { type: 'string' },
  playstyles: { type: 'string' },
} });
const repeats = Number(values.repeats);
if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('Set repeats to a positive integer.');
const engineVersion = values['engine-version'] === undefined ? undefined : Number(values['engine-version']);
if (engineVersion !== undefined && (!Number.isSafeInteger(engineVersion) || engineVersion < 5))
  throw new Error('The historical fixture benchmark requires engine version 5 or newer.');
const selected = values.competition ? [values.competition] : ['ucl', 'worldcup'];
if (selected.some(code => !['ucl', 'worldcup'].includes(code))) throw new Error('Choose ucl or worldcup.');
const playstyles = values.playstyles?.split(',');
if (playstyles?.some(style => !Object.values(appPlaystyle).includes(style))) throw new Error('Unknown playstyle.');
const candidates = values.candidates ? JSON.parse(readFileSync(values.candidates, 'utf8')) : { current: {} };
const evidence = JSON.parse(readFileSync(new URL('./cup-fixture-evidence.json', import.meta.url), 'utf8'));
const neutralFixtures = new Set(evidence.neutralFixtures.matches);

const cups = [new Archive('worldcup'), new Archive('ucl')];
const archives = [...new Set([...cups, ...Array.from(loadLeagues(cups[1]).values(), league => league.archive)])];
prepareHistories(archives);

const isGroup = stage => /group stage|league phase|^final round$/i.test(stage);
const section = (code, year) => year < (code === 'ucl' ? 2000 : 1998) ? 'earlier'
  : year <= (code === 'ucl' ? 2022 : 2018) ? 'modernReference' : 'recent';
const baseShapes = year => year < 1955 ? ['2-3-5', '3-2-2-3', '3-2-5']
  : year < 1970 ? ['4-2-4', '4-3-3', '3-2-2-3', '4-4-2']
  : year < 2000 ? ['4-4-2', '3-5-2', '4-3-3', '5-3-2', '4-5-1']
  : ['4-2-3-1', '4-3-3', '4-4-2', '3-4-3', '3-5-2', '4-4-1-1', '4-1-4-1', '5-3-2'];

function fixturesFor(archive) {
  const fixtures = archive.db.prepare(`
    SELECT m.match_id id, m.edition_year year, m.match_date date, m.stage, m.nominal_duration duration,
      m.home_team_id home, m.away_team_id away, m.home_goals homeGoals, m.away_goals awayGoals
    FROM matches m JOIN editions e USING (edition_year)
    WHERE e.status='completed' AND m.status='played' AND m.phase!='qualifying'
      AND m.home_goals IS NOT NULL AND m.away_goals IS NOT NULL
    ORDER BY m.edition_year, m.match_date, m.match_id`).all();
  const side = new Map();
  for (const { match_id, team_id, player_id } of archive.db.prepare(`
    SELECT match_id, team_id, player_id FROM match_sheets
    WHERE listed_role IN ('starter','starter_inferred_from_substitution')
    ORDER BY match_id, team_id, player_id`).iterate()) {
    const key = match_id + '/' + team_id;
    if (!side.has(key)) side.set(key, []);
    side.get(key).push(player_id);
  }

  const squads = new Map(archive.squads.map(squad => [squad.edition_year + '/' + squad.team_id, squad]));
  const squadCards = new Map();
  const XIs = new Map();
  const competition = engineCompetition(archive.code);
  const cfg = engineConfig(competition);
  const profiles = evidence.tactics.filter(profile => profile.competition === archive.code);

  function startingXI(id, match) {
    const playerIds = side.get(match.id + '/' + id);
    if (playerIds?.length !== 11 || new Set(playerIds).size !== 11) return;
    const key = match.year + '/' + id;
    const squad = squads.get(key);
    if (!squad) return;
    if (!squadCards.has(key)) squadCards.set(key, new Map(archive.roster(squad)
      .map(card => [card.player_id, engineCard(archive, card)])));
    const cards = playerIds.map(player => squadCards.get(key).get(player));
    if (cards.some(card => !card) || !cards.some(card => card.pos.includes('GK'))) return;
    const documented = profiles.find(profile => profile.teams.includes(id) && profile.editions.includes(match.year)
      && (!profile.matches || profile.matches.includes(match.id)));
    const gameProfile = historicalProfile(squad.team_code, match.year);
    const options = [...new Set([documented?.formation ?? gameProfile?.shape, ...baseShapes(match.year)].filter(Boolean))];
    const cacheKey = JSON.stringify([key, documented?.style, options, ...playerIds]);
    if (XIs.has(cacheKey)) return XIs.get(cacheKey);
    let best;
    for (const [index, formation] of options.entries()) {
      const players = autoArrange(cards, formation, { cfg });
      const loss = players.reduce((sum, card, i) => sum - positionPenalty(card, cfg.formations[formation][i].pos), index * 1.5);
      if (!best || loss < best.loss) best = { players, formation, loss };
    }
    const playstyle = engineTactics(undefined, documented?.style ?? gameProfile?.play ?? 'mid_block').playstyle;
    const plan = { name: squad.team_name, players: best.players, formation: best.formation,
      chemistryCompetition: archive.code, playstyle, mindset: PLAYSTYLES[playstyle].mindset };
    const entry = { plan, documented: documented?.style, team: id, year: match.year };
    XIs.set(cacheKey, entry);
    return entry;
  }

  const secondLegLeads = new Map();
  if (archive.code === 'ucl') {
    const ties = Map.groupBy(fixtures.filter(match => !isGroup(match.stage) && !/^(the )?final$/i.test(match.stage)),
      match => JSON.stringify([match.year, match.stage, ...[match.home, match.away].sort()]));
    for (const games of ties.values()) {
      if (games.length !== 2) continue;
      const [first, second] = games;
      if (first.home === second.away && first.away === second.home)
        secondLegLeads.set(second.id, first.awayGoals - first.homeGoals);
    }
  }
  const ready = [];
  const excluded = { missingRegulationScore: 0, incompleteXI: 0 };
  for (const fixture of fixtures) {
    const { id, year, stage, duration } = fixture;
    const score = duration <= 90 ? [fixture.homeGoals, fixture.awayGoals] : evidence.regulation[archive.code][id];
    if (!score) { excluded.missingRegulationScore++; continue; }
    if (score.some((goals, index) => !Number.isSafeInteger(goals) || goals < 0 || goals > [fixture.homeGoals, fixture.awayGoals][index]))
      throw new Error('Invalid regulation score for ' + id);
    const home = startingXI(fixture.home, fixture), away = startingXI(fixture.away, fixture);
    if (!home || !away) { excluded.incompleteXI++; continue; }
    const neutral = archive.code === 'worldcup' || neutralFixtures.has(id) || /^(the )?final$/i.test(stage) ||
      (year === 2020 && /^(quarter-finals|semi-finals)$/i.test(stage));
    ready.push({ id, year, home, away, score, neutral, lead: secondLegLeads.get(id) ?? 0,
      split: section(archive.code, year), stage: isGroup(stage) ? 'leagueOrGroup' : 'knockout' });
  }
  return { ready, excluded, available: fixtures.length };
}

const count = () => ({ matches: 0, goals: 0, scored: 0, wins: 0, draws: 0, losses: 0, eightGoals: 0 });
function add(totals, goals, conceded) {
  totals.matches++;
  totals.goals += goals + conceded;
  totals.scored += goals;
  totals.wins += Number(goals > conceded);
  totals.draws += Number(goals === conceded);
  totals.losses += Number(goals < conceded);
  totals.eightGoals += Number(Math.max(goals,conceded) >= 8);
}
const comparison = () => ({ archive: count(), simulated: count(), cohorts: new Set() });
const round = (value, digits) => Number(value.toFixed(digits));
function summarize(data) {
  const { matches: n, goals, scored, wins, draws, losses, eightGoals } = data;
  return n ? { n, goals: round(goals / n, 3), goalsFor: round(scored / n, 3), goalsAgainst: round((goals - scored) / n, 3),
    wdl: [wins, draws, losses].map(value => round(100 * value / n, 2)), eightGoalMatches: eightGoals } : null;
}
const summarizeComparison = entry => ({ archive: summarize(entry.archive), simulated: summarize(entry.simulated) });

function measure(code, fixtures, patch) {
  const competition = engineCompetition(code);
  const cfg = engineConfig(competition, 'realistic', undefined, undefined, engineVersion);
  Object.assign(cfg.match, patch?.match);
  cfg.competition = { ...cfg.competition, ...patch?.competition };
  cfg.playstyleCalibration = { ...cfg.playstyleCalibration, ...patch?.playstyleCalibration };
  const ratings = new WeakMap();
  const getRatings = side => {
    if (!ratings.has(side)) ratings.set(side, teamRatings(side.plan, competition, { cfg }));
    return ratings.get(side);
  };
  const aggregate = Object.fromEntries(['all', 'earlier', 'modernReference', 'recent', 'leagueOrGroup', 'knockout',
    'recentLeagueOrGroup', 'recentKnockout', 'recentFavourite'].map(key => [key, comparison()]));
  const styles = Object.fromEntries(PLAYSTYLE_LIST.map(style => [appPlaystyle[style], comparison()]));
  const styleClubs = new Map();
  const editions = new Map();
  for (const fixture of fixtures) {
    const { id, home, away, score, year, split, stage, lead, neutral } = fixture;
    const groups = [aggregate.all, aggregate[split], aggregate[stage]];
    if (split === 'recent') {
      groups.push(aggregate[stage === 'knockout' ? 'recentKnockout' : 'recentLeagueOrGroup']);
      if (!editions.has(year)) editions.set(year, comparison());
      groups.push(editions.get(year));
    }
    const hr = getRatings(home), ar = getRatings(away);
    const favourite = split === 'recent' && Math.abs(hr.overall - ar.overall) >= 1 ? (hr.overall > ar.overall ? 0 : 1) : -1;
    const labels = [home, away].map(team => {
      const style = styles[team.documented];
      if (!style) return [];
      style.cohorts.add(team.team + '/' + team.year);
      const key = team.documented + '/' + team.team;
      if (!styleClubs.has(key)) styleClubs.set(key, { name: team.plan.name, comparison: comparison(), editions: new Map(),
        fit: 0, midfieldEdge: 0 });
      const club = styleClubs.get(key);
      const own = team === home ? hr : ar, rival = team === home ? ar : hr;
      club.fit += own.styleFit;
      club.midfieldEdge += own.midfield - rival.midfield;
      if (!club.editions.has(year)) club.editions.set(year, comparison());
      return [style, club.comparison, club.editions.get(year)];
    });
    function record(key, outcome) {
      for (const group of groups) add(group[key], ...outcome);
      if (favourite >= 0) add(aggregate.recentFavourite[key], outcome[favourite], outcome[1 - favourite]);
      labels.forEach((groups,index) => {
        for (const group of groups) add(group[key],outcome[index],outcome[1-index]);
      });
    }
    record('archive', score);
    for (let i = 0; i < repeats; i++) {
      const { score: simulatedScore } = createMatch(home.plan, away.plan, {
        competition, cfg, neutral, lead, ratings: { home: hr, away: ar }, rng: rng(values.seed + '|' + id + '|' + i),
      }).playTo(90);
      record('simulated', simulatedScore);
    }
  }
  return {
    groups: Object.fromEntries(Object.entries(aggregate).map(([key, stats]) => [key, summarizeComparison(stats)])),
    editions: Object.fromEntries([...editions].map(([year, stats]) => [year, summarizeComparison(stats)])),
    styles: Object.fromEntries(Object.entries(styles).map(([style, stats]) => [style, {
      cohorts: stats.cohorts.size, sufficient: stats.archive.matches >= 20 && stats.cohorts.size >= 2, ...summarizeComparison(stats),
    }])),
    styleClubs: Object.fromEntries([...styleClubs].map(([key, club]) => [key, {
      name: club.name, ...summarizeComparison(club.comparison),
      fit: round(club.fit / club.comparison.archive.matches, 3),
      midfieldEdge: round(club.midfieldEdge / club.comparison.archive.matches, 3),
      editions: Object.fromEntries([...club.editions].map(([year, stats]) => [year, summarizeComparison(stats)])),
    }])),
  };
}

try {
  for (const archive of cups.filter(candidate => selected.includes(candidate.code))) {
    const { ready, available, excluded } = fixturesFor(archive);
    const fixtures = playstyles ? ready.filter(({ home, away }) =>
      playstyles.includes(home.documented) || playstyles.includes(away.documented)) : ready;
    console.log(JSON.stringify({ competition: archive.code, available, replayed: fixtures.length, excluded, playstyles }));
    for (const [label, patch] of Object.entries(candidates)) {
      console.log(JSON.stringify({ competition: archive.code, label, repeats, ...measure(archive.code, fixtures, patch[archive.code]) }));
    }
  }
} finally {
  for (const archive of archives) archive.db.close();
}
