/**
 * selftest.mjs — fast correctness checks for football-engine.mjs (about 5 seconds).  Run:  node selftest.mjs
 * Exits with code 1 if anything fails, so you can put it in CI. These test that the engine is CORRECT
 * (valid input, invariants, determinism). Whether it is BALANCED is calibrate.mjs's job.
 */
import * as E from '../src/game/engine/football-engine.mjs';

let passed = 0, failed = 0;
const ok = (cond, msg) => { if (cond) passed++; else { failed++; console.log('  FAIL:', msg); } };
const throws = (fn, part, msg) => {
  try { fn(); ok(false, `${msg} (did not throw)`); }
  catch (e) { ok(String(e.message).includes(part), `${msg} (threw "${e.message}", wanted "${part}")`); }
};
const section = name => console.log(name);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const XI = ['GK', 'RB', 'CB', 'CB', 'LB', 'CDM', 'CM', 'CM', 'RW', 'ST', 'LW'];
const eleven = (prefix, ovr = 86, extra = {}) => XI.map((pos, i) => ({ pid: prefix + i, name: prefix + i, year: 2020, ovr, pos: [pos], ...extra }));
const team = (name, ovr = 86, o = {}) => ({ name, formation: '4-3-3', players: E.autoArrange(eleven(name, ovr), '4-3-3'),
  mindset: 'balanced', playstyle: 'adaptiveMidBlock', matchesTogether: 0, ...o });

/* ───────── validation ───────── */
section('validation');
const A = team('A'), B = team('B');
ok(E.validateTeam(A) === undefined, 'a normal team validates');
throws(() => E.validateTeam({ ...A, mindset: 'nope' }), 'unknown mindset', 'unknown mindset');
throws(() => E.validateTeam({ ...A, mindset: 'attacking', playstyle: 'catenaccio' }), 'belongs to', 'playstyle from another mindset');
throws(() => E.validateTeam({ ...A, formation: '9-9-9' }), 'unknown formation', 'unknown formation');
throws(() => E.validateTeam({ ...A, players: A.players.slice(1) }), 'need 11', 'ten players');
throws(() => E.validateTeam({ ...A, players: A.players.map((p, i) => (i === 3 ? { ...p, pos: ['DM'] } : p)) }), 'unknown position', 'bad position name');
throws(() => E.validateTeam({ ...A, players: A.players.map((p, i) => (i === 3 ? { ...p, ovr: NaN } : p)) }), 'bad card', 'NaN rating');
throws(() => E.validateTeam({ ...A, players: A.players.map((p, i) => (i === 3 ? { ...p, roles: ['wizard'] } : p)) }), 'unknown role', 'bad role');
throws(() => E.validateTeam({ ...A, players: A.players.map((p, i) => (i === 3 ? { ...A.players[2] } : p)) }), 'twice', 'same person twice');
ok(E.validateTeam({ ...A, mindset: 'allOut' , playstyle: 'allOutAttack' }) === undefined, "old 'allOut' mindset alias still accepted");

/* ───────── cards without a year, or with no history, must never produce NaN ───────── */
section('missing data');
const noYear = { ...A, players: A.players.map(p => ({ ...p, year: undefined, history: [{ team: 'x', year: 2010 }] })) };
const r0 = E.teamRatings(noYear, 'ucl');
ok(Number.isFinite(r0.overall) && Number.isFinite(r0.chemistry), 'cards without a year still rate (no NaN)');
const bareCards = { ...A, players: A.players.map(p => ({ ...p, history: undefined, roles: undefined, school: undefined })) };
ok(Number.isFinite(E.teamRatings(bareCards, 'ucl').overall), 'cards with no history / roles / school still rate');

/* ───────── chemistry ───────── */
section('chemistry');
const mk = (pid, over = {}) => ({ pid, name: pid, year: 2010, ovr: 85, pos: ['CM'], history: [], ...over });
const club = n => Array.from({ length: n }, (_, k) => ({ team: 'club', year: 2010 - k }));
const strangers = E.pairChemistry(mk('a'), mk('b')).value;
const oneSeason = E.pairChemistry(mk('a', { history: club(1) }), mk('b', { history: club(1) })).value;
const fiveSeasons = E.pairChemistry(mk('a', { history: club(5) }), mk('b', { history: club(5) })).value;
ok(strangers < oneSeason && oneSeason < fiveSeasons, 'more shared seasons -> more chemistry');
ok(fiveSeasons <= 1 && strangers >= 0, 'pair chemistry stays inside 0..1');
const sym1 = E.pairChemistry(mk('a', { history: club(3) }), mk('b', { history: club(2), year: 2012 })).value;
const sym2 = E.pairChemistry(mk('b', { history: club(2), year: 2012 }), mk('a', { history: club(3) })).value;
ok(near(sym1, sym2, 1e-12), 'pair chemistry is symmetric');
const nation = E.pairChemistry(mk('a', { nation: 'ARG' }), mk('b', { nation: 'ARG' })).value;
ok(nation > strangers, 'same nation adds chemistry');
const key = E.partnershipKey('a', 'b');
ok(E.partnershipKey('b', 'a') === key, 'partnershipKey ignores order');
const cfgP = { ...E.CONFIG, chem: { ...E.CONFIG.chem, partnerships: { [key]: 0.1 } } };
ok(E.pairChemistry(mk('a'), mk('b'), { cfg: cfgP }).value > strangers, 'a curated partnership adds chemistry');
// the same reference-style squad must score the same chemistry in every formation (no free strength from a shape)
const spread = E.FORMATION_LIST.map(f => E.teamChemistry({ formation: f, matchesTogether: 60, players: E.FORMATIONS[f].map((sl, i) => ({ pid: 'r' + i, ovr: 85, pos: [sl.pos], year: 2012, history: [] })) }).score);
ok(Math.max(...spread) - Math.min(...spread) < 1e-6, 'reference squad: identical chemistry in all 15 formations');
// shared seasons from the squads you store
const hist = E.buildHistories([{ team: 'barca', year: 2010, pids: ['m', 'x'] }, { team: 'ARG', year: 2010, nat: true, pids: ['m'] }, { team: 'barca', year: 2010, pids: ['m'] }]);
ok(hist.get('m').length === 2 && hist.get('x').length === 1, 'buildHistories de-duplicates club-years');
ok(E.sharedSeasons({ year: 2010, history: hist.get('m') }, { year: 2010, history: hist.get('x') }) > 0.9, 'sharedSeasons finds the common club season');

/* ───────── playstyle fit ───────── */
section('playstyle fit');
for (const id of E.PLAYSTYLE_LIST) {
  const f = E.styleFitParts({ ...A, mindset: E.PLAYSTYLES[id].mindset, playstyle: id });
  ok(f.squad >= 0 && f.squad <= 1 && f.total >= 0 && f.total <= 1, `${id}: fit stays inside 0..1`);
}
// one player fills one need: a squad of ten identical 'creator+finisher' cards cannot satisfy a 6-creator AND 2-finisher plan twice
const multi = { ...A, mindset: 'attacking', playstyle: 'tikiTaka', players: A.players.map((p, i) => (i ? { ...p, roles: ['creator', 'finisher', 'builder'] } : p)) };
ok(E.styleFitParts(multi).squad <= 1, 'multi-role squad cannot exceed full fit');
ok(E.shapeMatch('4-3-3', 'tikiTaka') === 1 && E.shapeMatch('5-4-1', 'tikiTaka') === -1, 'shapeMatch good / poor');
throws(() => E.validateTeam({ ...A, mindset: 'balanced', playstyle: 'tikiTaka' }), 'belongs to', 'playstyle must match its mindset');
ok(E.PLAYSTYLE_LIST.length === 13 && E.MINDSET_LIST.length === 5 && E.FORMATION_LIST.length === 15, 'menu sizes: 13 playstyles, 5 mindsets, 15 formations');
for (const m of E.MINDSET_LIST) ok(E.playstylesFor(m).length >= 2, `${m} has a playstyle dropdown`);

/* ───────── ratings and arrangement ───────── */
section('ratings');
const shuffled = [...A.players].reverse();
const arranged = E.autoArrange(shuffled, '4-3-3');
ok(new Set(arranged.map(p => p.pid)).size === 11, 'autoArrange keeps all 11 players');
ok(arranged[0].pos[0] === 'GK', 'autoArrange puts the keeper in goal');
const rr = E.teamRatings(A, 'ucl');
ok(near(rr.attack, rr.parts.attack.total, 1e-9), 'ratings parts add up to the total');
ok(near(E.strength(rr), rr.overall, 1e-9), 'strength() equals overall');
const better = E.teamRatings(team('C', 90), 'ucl').overall, worse = E.teamRatings(team('D', 80), 'ucl').overall;
ok(better > rr.overall && rr.overall > worse, 'higher ovr -> higher overall');
for (const f of E.FORMATION_LIST) {
  const t = { ...A, formation: f, players: E.autoArrange(A.players, f) };
  ok(Number.isFinite(E.teamRatings(t, 'ucl').overall), `${f}: rates`);
}
const best = E.bestFormation(A.players, { competition: 'ucl' });
ok(E.FORMATION_LIST.includes(best.formation) && best.players.length === 11, 'bestFormation returns a formation and an XI');

/* ───────── presets ───────── */
section('presets');
const same = E.tuneConfig();
ok(same.match.kAttackDefence === E.CONFIG.match.kAttackDefence && same.chem.cap === E.CONFIG.chem.cap
  && same.ratings.styleFitRange === E.CONFIG.ratings.styleFitRange, 'tuneConfig() with no dials changes nothing');
for (const name of ['realistic', 'skillful', 'arcade', 'mastermind']) {
  const p = E.predict(A, B, { n: 300, cfg: E.PRESETS[name] });
  ok(near(p.homeWin + p.draw + p.awayWin, 1, 1e-9), `${name}: predict probabilities add to 1`);
}
const dc = E.predict(team('S', 90), team('W', 82), { n: 1500, cfg: E.PRESETS.realistic }).homeWin;
const dm = E.predict(team('S', 90), team('W', 82), { n: 1500, cfg: E.PRESETS.mastermind }).homeWin;
ok(dm > dc, 'mastermind makes the better squad win more often than realistic');

/* ───────── matches ───────── */
section('matches');
const m1 = E.createMatch(A, B, { seed: 'same' }).playTo(90), m2 = E.createMatch(A, B, { seed: 'same' }).playTo(90);
ok(JSON.stringify(m1) === JSON.stringify(m2), 'same seed -> identical match');
const m3 = E.createMatch(A, B, { seed: 'other' }).playTo(90);
ok(m3 !== m1, 'different seeds are allowed to differ');
ok(m1.events.filter(e => e.type === 'goal').length === m1.score[0] + m1.score[1], 'goal events match the scoreline');
ok(m1.events.every(e => e.minute >= 1 && e.minute <= 90), 'event minutes are 1..90');
// goals counted per side
const mid = E.createMatch(A, B, { seed: 'half' });
const half = mid.playTo(45);
ok(half.minute === 45, 'playTo(45) stops at 45');
const full = mid.playTo(90);
ok(full.score[0] >= half.score[0] && full.score[1] >= half.score[1], 'score never goes down');
// tactics change mid-match
const t = E.createMatch(A, B, { seed: 'tac' });
t.playTo(60);
t.setTactics('home', { mindset: 'ultraAttacking' });
ok(t.result().minute === 60, 'setTactics does not move the clock');
throws(() => t.setTactics('home', { mindset: 'nope' }), 'Unknown mindset', 'bad mindset rejected mid-match');
throws(() => t.setTactics('home', { playstyle: 'nope' }), 'Unknown playstyle', 'bad playstyle rejected mid-match');
throws(() => t.setTactics('home', { mindset: 'attacking', playstyle: 'catenaccio' }), 'belongs to', 'mismatched pair rejected mid-match');
throws(() => t.setTactics('home', { formation: '1-1-1' }), 'Unknown formation', 'bad formation rejected mid-match');
t.setTactics('home', { formation: '4-4-2' });
t.playTo(90);
ok(Number.isFinite(t.result().xg[0]), 'a formation change mid-match keeps the match running');
ok(A.formation === '4-3-3' && A.mindset === 'balanced', "setTactics never edits the caller's team object");
// neutral competitions give nobody a home edge
let hw = 0, aw = 0;
const rngN = E.makeRng('neutral');
for (let i = 0; i < 4000; i++) { const [x, y] = E.createMatch(A, B, { competition: 'worldCup', rng: rngN }).playTo(90).score; if (x > y) hw++; else if (y > x) aw++; }
ok(near(hw / 4000, aw / 4000, 0.04), `World Cup is neutral: home ${hw} vs away ${aw} wins`);
let hl = 0, al = 0; const rngH = E.makeRng('home');
for (let i = 0; i < 4000; i++) { const [x, y] = E.createMatch(A, B, { competition: 'premierLeague', rng: rngH }).playTo(90).score; if (x > y) hl++; else if (y > x) al++; }
ok(hl > al * 1.15, `Premier League has a home edge: home ${hl} vs away ${al} wins`);
throws(() => E.teamRatings(A, 'moonLeague'), 'Unknown competition', 'unknown competition');

/* ───────── ties ───────── */
section('ties');
const rngT = E.makeRng('ties');
let shoot = 0, extra = 0;
for (let i = 0; i < 600; i++) {
  const one = E.playTie(A, B, { legs: 1, rng: rngT });
  ok(one.winner === 0 || one.winner === 1, 'one-leg tie has a winner');
  const two = E.playTie(A, B, { legs: 2, rng: rngT });
  ok(two.winner === 0 || two.winner === 1, 'two-leg tie has a winner');
  ok(two.legs.length === 2, 'two-leg tie plays two legs');
  if (one.penalties) shoot++;
  if (one.legs[0].minute > 90) extra++;
}
ok(shoot > 20 && shoot < 160, `about 10% of one-off ties go to penalties (${shoot}/600)`);
ok(extra > shoot, 'extra time happens more often than penalties');

/* ───────── league ───────── */
section('league');
const teams = Array.from({ length: 20 }, (_, i) => team('T' + i, 80 + (i % 7)));
const lg = E.simulateLeague(teams, { competition: 'premierLeague', seed: 'lg' });
ok(lg.table.length === 20 && lg.table.every(r => r.P === 38), 'every club plays 38');
ok(lg.table.reduce((s, r) => s + r.GF, 0) === lg.table.reduce((s, r) => s + r.GA, 0), 'goals for = goals against');
ok(lg.table.every(r => r.Pts === 3 * r.W + r.D && r.W + r.D + r.L === r.P), 'points add up');
ok(lg.fixtures.length === 380, '380 fixtures for 20 clubs');
ok(lg.table.every((r, i, a) => !i || a[i - 1].Pts >= r.Pts), 'table is sorted by points');
ok(lg.teams.length === 20 && lg.teams.every(t => t.matchesTogether === 38), 'league returns squads with grown chemistry');
ok(teams.every(t => t.matchesTogether === 0), "league never edits the caller's teams");
const odd = E.simulateLeague(teams.slice(0, 5), { competition: 'laLiga', seed: 'odd', legs: 1 });
ok(odd.fixtures.length === 10, 'five clubs single round robin -> 10 fixtures (odd count handled)');
const lg2 = E.simulateLeague(teams, { competition: 'premierLeague', seed: 'lg' });
ok(JSON.stringify(lg2.table) === JSON.stringify(lg.table), 'same seed -> same league table');

/* ───────── AI manager ───────── */
section('AI manager');
for (const comp of Object.keys(E.COMPETITIONS)) {
  const ai = E.aiTactics(A, B, comp, { pickFormation: true });
  ok(E.validateTeam(ai) === undefined, `${comp}: AI returns a valid team`);
}
const blindDefault = E.aiTactics(A, B, 'ucl', { blind: true });
const blindExplicit = E.aiTactics(A, B, 'ucl', { blind: true, caution: E.AI_BLIND_CAUTION });
ok(blindDefault.playstyle === blindExplicit.playstyle, 'blind mode defaults to AI_BLIND_CAUTION');
const adv = E.adviseTactics(A, B, { competition: 'ucl', formations: E.FORMATION_LIST, top: 5 });
ok(adv.length === 5 && adv.every((o, i, a) => !i || a[i - 1].score >= o.score), 'adviseTactics returns the best first');
ok(adv.every(o => near(o.win + o.draw + o.loss, 1, 1e-9)), 'advice probabilities add to 1');
const top = adv[0], played = E.predict({ ...A, formation: top.formation, players: E.autoArrange(A.players, top.formation), mindset: top.mindset, playstyle: top.playstyle }, B, { n: 4000, neutral: true });
ok(near(played.homeWin, top.win, 0.04), `advisor's win% (${(100 * top.win).toFixed(0)}) matches a simulation (${(100 * played.homeWin).toFixed(0)})`);
const lvl0 = Array.from({ length: 80 }, () => E.aiTactics(A, B, 'ucl', { pickFormation: true, level: 0, rng: E.makeRng(String(Math.random())) }).playstyle);
ok(new Set(lvl0).size > 3, 'level 0 AI plays varied (random) tactics');

console.log(`\n${failed ? 'FAILED' : 'OK'}: ${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
