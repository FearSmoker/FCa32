/**
 * example.mjs — how to plug football-engine.mjs into a drafting game.  Run:  node example.mjs
 * Every step below is something your game screen does. Read it top to bottom.
 */
import * as E from '../../src/game/engine/football-engine.mjs';

/* ── 1. CARDS ─ the one thing you must provide is history: which squads each PERSON has been in ──────────────────────────
 * You already store squads (club-year line-ups, national-team tournaments). buildHistories() turns them into card.history.
 * pid is the PERSON (Messi 2010 and Messi 2022 share it); year is the edition you drafted.                              */
const years = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const squads = [
  ...years(2005, 2021).map(y => ({ team: 'barcelona', year: y,
    pids: ['messi', ...(y <= 2015 ? ['xavi'] : []), ...(y <= 2018 ? ['iniesta'] : [])] })),
  { team: 'ARG', year: 2022, nat: true, pids: ['messi', 'dimaria', 'alvarez'] },      // national-team tournaments set nat:true
  { team: 'ARG', year: 2014, nat: true, pids: ['messi', 'dimaria'] },
  { team: 'ESP', year: 2010, nat: true, pids: ['xavi', 'iniesta'] },
];
const history = E.buildHistories(squads);          // Map pid -> [{ team, year, nat? }]
const card = (pid, o) => ({ pid, name: pid, history: history.get(pid) ?? [], ...o });

const messi   = card('messi',   { year: 2022, ovr: 93, pos: ['RW'], roles: ['creator', 'finisher'], nation: 'ARG', lang: 'es' });
const xavi    = card('xavi',    { year: 2012, ovr: 90, pos: ['CM'], roles: ['builder'],              nation: 'ESP', lang: 'es' });
const iniesta = card('iniesta', { year: 2012, ovr: 91, pos: ['CM'], roles: ['creator'],              nation: 'ESP', lang: 'es' });
const dimaria = card('dimaria', { year: 2022, ovr: 86, pos: ['LW'], roles: ['wide'],                 nation: 'ARG', lang: 'es' });
const alvarez = card('alvarez', { year: 2022, ovr: 82, pos: ['ST'], roles: ['finisher'],             nation: 'ARG', lang: 'es' });
const nobody  = card('nobody',  { year: 2022, ovr: 85, pos: ['CM'] });                 // no shared history with anyone

/* ── 2. CHEMISTRY ─ pairChemistry explains itself, so the UI can say WHY two players click ───────────────────────────── */
console.log('CHEMISTRY WITH MESSI (0-100). Club seasons count even in a World Cup draft.');
for (const [name, other] of [['xavi', xavi], ['iniesta', iniesta], ['dimaria', dimaria], ['alvarez', alvarez], ['nobody', nobody]]) {
  const c = E.pairChemistry(messi, other);
  console.log(`  ${name.padEnd(8)} ${String(Math.round(100 * c.value)).padStart(3)}   shared seasons ${c.seasons.toFixed(1)}  (familiarity ${c.familiarity.toFixed(2)}, role/school fit ${c.fit.toFixed(2)}, same nation/language ${c.culture.toFixed(2)})`);
}

/* ── 3. A TEAM ─ 11 cards in formation-slot order. autoArrange() puts each card in its best slot ───────────────────────── */
const filler = (prefix, ovr, extra = {}) => ['GK', 'RB', 'CB', 'CB', 'LB', 'CDM', 'CM', 'CM', 'RW', 'ST', 'LW']
  .map((pos, i) => ({ pid: prefix + i, name: prefix + i, year: 2022, ovr, pos: [pos], history: [], ...extra }));
const myXI = [...filler('me', 84).slice(0, 5), filler('me', 85)[5], xavi, iniesta, messi, alvarez, dimaria];   // GK, back four, CDM, 2 CM, RW, ST, LW
const me = { name: 'Me', formation: '4-3-3', players: E.autoArrange(myXI, '4-3-3'), mindset: 'balanced', playstyle: 'adaptiveMidBlock' };
const rival = { name: 'Rival', formation: '4-4-2', players: E.autoArrange(filler('rv', 86), '4-4-2'), mindset: 'defensive', playstyle: 'lowBlock' };
E.validateTeam(me); E.validateTeam(rival);          // throws a readable error for bad input: call it when a user saves a team

/* ── 4. WHY IS MY TEAM RATED THIS WAY? ─ explainRatings splits every line into quality / presence / chemistry / fit ───── */
const x = E.explainRatings(me, 'worldCup');
console.log('\nRATING BREAKDOWN (rating points, line by line)');
for (const line of ['attack', 'midfield', 'defence'])
  console.log(`  ${line.padEnd(8)} quality ${x[line].quality.toFixed(1)}  shape ${x[line].presence.toFixed(1)}  chemistry ${x[line].chemistry.toFixed(1)}  squad-fit ${x[line].fit.toFixed(1)}  = ${x[line].total.toFixed(1)}`);
console.log(`  team chemistry ${x.chem.score.toFixed(0)}/100 (neutral = ${E.CONFIG.chem.neutral}), strongest links:`,
  x.chem.links.sort((a, b) => b.value * b.importance - a.value * a.importance).slice(0, 3)
    .map(l => `${me.players[l.from].name}-${me.players[l.to].name} ${Math.round(100 * l.value)}`).join(', '));

/* ── 5. THE ASSISTANT MANAGER ─ ranks every formation x playstyle against THIS rival. The AI opponent uses the same maths ── */
const advice = E.adviseTactics(me, rival, { competition: 'worldCup', formations: E.FORMATION_LIST, top: 3 });
console.log('\nASSISTANT SAYS:', advice.map(o => `${o.formation} ${o.playstyle} (${Math.round(100 * o.win)}% win)`).join(' | '));
const plan = advice[0];
const tuned = { ...me, formation: plan.formation, players: E.autoArrange(me.players, plan.formation), mindset: plan.mindset, playstyle: plan.playstyle };

/* ── 6. ODDS FOR A SCOUTING SCREEN, then a match you can steer ────────────────────────────────────────────────────────── */
const odds = E.predict(tuned, rival, { competition: 'worldCup', n: 4000 });
console.log(`ODDS  win ${Math.round(100 * odds.homeWin)}%  draw ${Math.round(100 * odds.draw)}%  lose ${Math.round(100 * odds.awayWin)}%  (avg goals ${odds.goals.map(g => g.toFixed(1)).join('-')})`);

const match = E.createMatch(tuned, rival, { competition: 'worldCup', seed: 'final', cfg: E.PRESETS.skillful });
const half = match.playTo(45);
console.log(`\nHALF TIME ${half.score.join('-')}`);
if (half.score[0] <= half.score[1]) match.setTactics('home', { mindset: 'ultraAttacking' });   // the player's half-time talk
else match.setTactics('home', { mindset: 'defensive' });                                       // protect the lead
const full = match.playTo(90);
console.log(`FULL TIME ${full.score.join('-')}   xG ${full.xg.map(v => v.toFixed(1)).join('-')}`);
for (const e of full.events) console.log(`  ${String(e.minute).padStart(2)}' ${e.type.padEnd(13)} ${e.side} ${e.player ?? ''}${e.assist ? ` (assist ${e.assist})` : ''}${e.penalty ? ' (pen)' : ''}`);

/* ── 7. KNOCKOUTS ─ extra time and penalties included ─────────────────────────────────────────────────────────────────── */
const tie = E.playTie(tuned, rival, { legs: 2, competition: 'ucl', seed: 'semi-2' });
console.log(`\nTIE (2 legs) winner: ${tie.winner === 0 ? 'Me' : 'Rival'}, aggregate ${tie.aggregate.join('-')}${tie.penalties ? `, penalties ${tie.penalties.join('-')}` : ''}`);

/* ── 8. A SIMULATED LEAGUE ─ AI clubs pick a season-long identity: blind:true (no known opponent, steady prior) ───────── */
const clubs = Array.from({ length: 20 }, (_, i) => {
  const t = { name: 'Club ' + (i + 1), formation: '4-3-3', mindset: 'balanced', players: E.autoArrange(filler('c' + i + '_', 80 + (i % 8)), '4-3-3') };
  return E.aiTactics(t, t, 'premierLeague', { pickFormation: true, blind: true });
});
const season = E.simulateLeague(clubs, { competition: 'premierLeague', seed: 'season-1' });
console.log('\nLEAGUE TOP 3:', season.table.slice(0, 3).map(r => `${r.name} ${r.Pts} pts (${r.GF}-${r.GA})`).join(' | '));
// season.teams = the same clubs with matchesTogether grown by 38: save them so next season's chemistry carries over

/* ── 9. DIFFICULTY ─ same engine, four presets. Pass one as cfg to predict / createMatch / playTie / simulateLeague ───── */
console.log('\nYOUR WIN CHANCE vs the rival, per preset (tuned tactics):');
for (const name of ['realistic', 'skillful', 'arcade', 'mastermind'])
  console.log(`  ${name.padEnd(11)} ${Math.round(100 * E.predict(tuned, rival, { competition: 'worldCup', n: 3000, cfg: E.PRESETS[name] }).homeWin)}%`);

/* ── 10. ON YOUR REAL CARD POOL (do this once, offline) ───────────────────────────────────────────────────────────────────
 *   const drafts = [...];   // ~500 teams drafted the way your players draft, across all 15 formations
 *   const r = E.calibrateToPool(drafts, { apply: true });   // sets CONFIG.chem.neutral and CONFIG.ratings.styleBase
 *   console.log(r);                                          // paste r.chemNeutral and r.styleBase into CONFIG so it persists
 * Then run  node calibrate.mjs  to check the balance, and  node selftest.mjs  to check nothing broke.                      */
