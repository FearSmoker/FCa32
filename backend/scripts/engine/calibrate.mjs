/**
 * calibrate.mjs — balance checks for football-engine.mjs.   Run:  node calibrate.mjs [section]
 * Sections: goals curve levers formations balance mindset manager draft ceiling upset decomp league presets misc expert
 *           (default: all).  N=3000 node calibrate.mjs draft   shrinks the heavy sections for a quick run.
 * It builds a synthetic card pool, so it runs without your data. Re-run it on your own cards by replacing makeWorld().
 */
import * as E from '../../src/game/engine/football-engine.mjs';
const { CONFIG, COMPETITIONS, FORMATIONS, FORMATION_LIST, MINDSETS, MINDSET_LIST, PLAYSTYLES, PLAYSTYLE_LIST, DEFAULT_PLAYSTYLE,
  ROLE_BY_POS, teamRatings, explainRatings, createMatch, makeRng, playTie, autoArrange, aiTactics, styleEdge, styleFitParts,
  simulateLeague, pairChemistry, teamChemistry, penaltyShootout, positionPenalty, adviseTactics } = E;

const only = process.argv[2];
const run = name => !only || only === name;
const SCALE = process.env.N ? +process.env.N / 6000 : 1;
const pct = x => (100 * x).toFixed(1).padStart(5) + '%';
const f2 = x => x.toFixed(2).padStart(6);
const head = t => console.log(`\n${'═'.repeat(100)}\n${t}\n${'═'.repeat(100)}`);
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const variance = a => { const m = mean(a); return mean(a.map(x => (x - m) ** 2)); };
const cov = (a, b) => { const ma = mean(a), mb = mean(b); return mean(a.map((x, i) => (x - ma) * (b[i] - mb))); };
const SHORT = { ultraLowBlock: 'ULB', catenaccio: 'CAT', lowBlock: 'LoB', longBallCounter: 'LBC', adaptiveMidBlock: 'AMB',
  shortBallCounter: 'SBC', wideBuildUp: 'WBU', tikiTaka: 'TT', verticalPossession: 'VP', wingPlay: 'WP', highLine: 'HL',
  gegenpress: 'GP', allOutAttack: 'AOA' };

// playstyle fit switched OFF: for tests that must isolate one lever from the squad-role bonus
const NOFIT = { ...CONFIG, ratings: { ...CONFIG.ratings, styleFitRange: 0 } };
const NOEDGE = { ...NOFIT, match: { ...NOFIT.match, styleEdge: 0 } };

/* ───────── hand-built squads (flat ovr, controllable) ───────── */

/** Roles for a formation's 10 outfield slots that satisfy `style`'s needs exactly (fit = 1). */
function planFor(style, formation) {
  const slots = FORMATIONS[formation].slice(1);
  const pool = [];
  for (const [roles, need] of PLAYSTYLES[style].needs) for (let k = 0; k < need; k++) pool.push(roles[k % roles.length]);
  const out = Array(slots.length).fill(null);
  slots.forEach((sl, i) => { const j = pool.indexOf(ROLE_BY_POS[sl.pos]); if (j >= 0) out[i] = pool.splice(j, 1)[0]; });
  slots.forEach((sl, i) => { if (!out[i]) out[i] = pool.length ? pool.shift() : ROLE_BY_POS[sl.pos]; });
  return out;
}

/** flat squad. bonded: seasons all 11 spent together at one club (0 = strangers). plan: playstyle its roles were built for. */
function squad({ name = 'T', ovr = 86, formation = '4-3-3', playstyle, mindset, plan = null, bonded = 0, nation = false, ovrs = null } = {}) {
  mindset ??= playstyle ? PLAYSTYLES[playstyle].mindset : 'balanced';
  playstyle ??= DEFAULT_PLAYSTYLE[mindset];
  const roles = plan ? planFor(plan, formation) : null;
  const year = 2012;
  const players = FORMATIONS[formation].map((s, i) => ({
    pid: `${name}-${i}`, name: `${name}${i}`, year, ovr: ovrs ? ovrs[i] : ovr, pos: [s.pos],
    roles: [roles && i > 0 ? roles[i - 1] : ROLE_BY_POS[s.pos]],
    nation: nation ? 'X' : undefined,
    history: Array.from({ length: bonded }, (_, k) => ({ team: `${name}-club`, year: year - k })),
  }));
  return { name, formation, players, mindset, playstyle, matchesTogether: 0 };
}

/** n matches A vs B, with A listed first. Returns W/D/L etc. from A's view. cfgA/cfgB: how each side's RATING is computed. */
function duel(A, B, { n = 40000, competition = 'ucl', neutral = true, seed = 'duel', cfg = NOFIT, cfgA = cfg, cfgB = cfg } = {}) {
  const ra = teamRatings(A, competition, { cfg: cfgA }), rb = teamRatings(B, competition, { cfg: cfgB });
  const rng = makeRng(seed);
  let w = 0, d = 0, l = 0, gf = 0, ga = 0, reds = 0;
  for (let i = 0; i < n; i++) {
    const r = createMatch(A, B, { competition, neutral, rng, cfg, ratings: { home: ra, away: rb } }).playTo(90);
    const [x, y] = r.score; gf += x; ga += y; reds += r.reds[0] + r.reds[1];
    if (x > y) w++; else if (x === y) d++; else l++;
  }
  return { w: w / n, d: d / n, l: l / n, gf: gf / n, ga: ga / n, goals: (gf + ga) / n, reds: reds / n,
    pts: (3 * w + d) / n, edge: (w - l) / n, ra, rb };
}

/** chance A goes through a knockout (extra time + penalties) */
function advance(A, B, { n = 20000, competition = 'ucl', legs = 1, seed = 'tie', cfg = NOFIT, neutral = true } = {}) {
  const ra = teamRatings(A, competition, { cfg }), rb = teamRatings(B, competition, { cfg });
  const rng = makeRng(seed);
  let a = 0, pens = 0;
  for (let i = 0; i < n; i++) {
    const t = playTie(A, B, { legs, competition, rng, cfg, neutral, ratings: { home: ra, away: rb } });
    if (t.winner === 0) a++;
    if (t.penalties) pens++;
  }
  return { adv: a / n, pens: pens / n };
}

/* ───────── synthetic world of cards (for chemistry, drafts, leagues) ───────── */

const POS_COUNT = { GK: 70, CB: 200, RB: 90, LB: 90, CDM: 110, CM: 170, CAM: 90, RW: 90, LW: 90, ST: 150,
  RM: 30, LM: 30, RWB: 25, LWB: 25, CF: 30 };
const SECOND = { GK: [], CB: ['CDM'], RB: ['RWB', 'RM'], LB: ['LWB', 'LM'], CDM: ['CM', 'CB'], CM: ['CDM', 'CAM'],
  CAM: ['CM', 'CF'], RW: ['RM', 'ST'], LW: ['LM', 'ST'], ST: ['CF', 'RW'], RM: ['RW', 'CM'], LM: ['LW', 'CM'],
  RWB: ['RB', 'RM'], LWB: ['LB', 'LM'], CF: ['ST', 'CAM'] };
const ALT_ROLE = { CB: ['stopper', 'stopper', 'builder'], CDM: ['winner', 'winner', 'builder', 'stopper'],
  CM: ['runner', 'creator', 'builder', 'winner'], CAM: ['creator', 'creator', 'runner'],
  RW: ['wide', 'wide', 'finisher', 'creator'], LW: ['wide', 'wide', 'finisher', 'creator'],
  ST: ['finisher', 'finisher', 'target', 'creator'], RB: ['runner', 'wide', 'stopper'], LB: ['runner', 'wide', 'stopper'],
  RM: ['wide', 'runner'], LM: ['wide', 'runner'], RWB: ['runner', 'wide'], LWB: ['runner', 'wide'], CF: ['creator', 'finisher'],
  GK: ['keeper'] };
const gaussR = rng => Math.sqrt(-2 * Math.log(rng() || 1e-12)) * Math.cos(2 * Math.PI * rng());

function makeWorld(seed = 'world', { clubs = 24, nations = 16 } = {}) {
  const rng = makeRng(seed);
  const clubW = Array.from({ length: clubs }, (_, i) => (i < 8 ? 3 : 1));
  const wsum = clubW.reduce((s, x) => s + x, 0);
  const pickClub = () => { let r = rng() * wsum; for (let i = 0; i < clubs; i++) if ((r -= clubW[i]) <= 0) return i; return 0; };
  const players = [];
  let id = 0;
  for (const [pos, count] of Object.entries(POS_COUNT)) for (let k = 0; k < count; k++, id++) {
    const start = 1998 + Math.floor(rng() * 22), len = 8 + Math.floor(rng() * 8);
    const years = Array.from({ length: len }, (_, i) => start + 1 + i).filter(y => y <= 2026);
    const history = [];
    for (let i = 0; i < years.length;) {
      const stint = 2 + Math.floor(rng() * 4), club = 'club' + pickClub();
      for (let j = 0; j < stint && i < years.length; j++, i++) history.push({ team: club, year: years[i] });
    }
    const nat = Math.floor(rng() * nations);
    for (const y of years) if (y % 2 === 0 && rng() < 0.5) history.push({ team: 'N' + nat, year: y, nat: true });
    const roles = [rng() < 0.55 ? ROLE_BY_POS[pos] : ALT_ROLE[pos][Math.floor(rng() * ALT_ROLE[pos].length)]];
    const sec = SECOND[pos];
    players.push({
      pid: 'p' + id, name: 'P' + id, year: years[Math.floor(rng() * years.length)],
      ovr: Math.max(74, Math.min(97, Math.round(85 + gaussR(rng) * 3.5))),
      pos: sec.length && rng() < 0.4 ? [pos, sec[Math.floor(rng() * sec.length)]] : [pos],
      roles, nation: 'N' + nat, lang: 'L' + Math.floor(nat / 2), history,
    });
  }
  const byPos = {};
  for (const p of players) (byPos[p.pos[0]] ||= []).push(p);
  const byClubYear = new Map();
  for (const p of players) for (const h of p.history) if (!h.nat) {
    const k = `${h.team}|${h.year}`;
    if (!byClubYear.has(k)) byClubYear.set(k, []);
    byClubYear.get(k).push(p);
  }
  return { rng, players, byPos, byClubYear, clubYears: [...byClubYear.keys()].filter(k => byClubYear.get(k).length >= 14) };
}

const sample = (arr, rng) => arr[Math.floor(rng() * arr.length)];

/** completely random draft */
function draftRandom(world, formation = '4-3-3') {
  const used = new Set();
  return FORMATIONS[formation].map(sl => {
    let p; do p = sample(world.byPos[sl.pos], world.rng); while (used.has(p.pid));
    used.add(p.pid); return p;
  });
}
/** "club core" draft: as many as possible from one club-season, the rest random */
function draftCore(world, formation = '4-3-3') {
  const key = sample(world.clubYears, world.rng), year = +key.split('|')[1];
  const pool = world.byClubYear.get(key).map(p => ({ ...p, year }));
  const used = new Set();
  return FORMATIONS[formation].map(sl => {
    const mine = pool.filter(p => !used.has(p.pid) && p.pos.includes(sl.pos)).sort((a, b) => b.ovr - a.ovr)[0];
    let p = mine;
    if (!p) do p = sample(world.byPos[sl.pos], world.rng); while (used.has(p.pid));
    used.add(p.pid); return p;
  });
}
/** draft game: for each slot you are shown `k` random cards; `how` decides the pick */
function draftGame(world, how, formation = '4-3-3', k = 5) {
  const picked = [], used = new Set();
  const coachNeeds = how === 'coach' ? PLAYSTYLES[PLAYSTYLE_LIST[Math.floor(world.rng() * PLAYSTYLE_LIST.length)]].needs : [];
  for (const sl of FORMATIONS[formation]) {
    const options = [];
    while (options.length < k) { const p = sample(world.byPos[sl.pos], world.rng); if (!used.has(p.pid) && !options.includes(p)) options.push(p); }
    let choice;
    if (how === 'random') choice = options[0];
    else if (how === 'ovr') choice = options.reduce((b, p) => (p.ovr > b.ovr ? p : b));
    else if (how === 'coach') {   // high-IQ user: commits to a playstyle, drafts the roles it needs + chemistry + rating
      const roleOf = p => (p.roles && p.roles[0]) || ROLE_BY_POS[p.pos[0]];
      const have = coachNeeds.map(([roles]) => picked.filter(q => roles.includes(roleOf(q))).length);
      const fills = p => coachNeeds.some(([roles, n], i) => roles.includes(roleOf(p)) && have[i] < n);
      const score = p => p.ovr + (picked.length ? 12 * mean(picked.map(q => pairChemistry(p, q).value)) : 0) + (sl.pos !== 'GK' && fills(p) ? 2.5 : 0);
      choice = options.reduce((b, p) => (score(p) > score(b) ? p : b));
    }
    else {   // smart: rating + chemistry with who is already in
      const score = p => p.ovr + (picked.length ? 12 * mean(picked.map(q => pairChemistry(p, q).value)) : 0);
      choice = options.reduce((b, p) => (score(p) > score(b) ? p : b));
    }
    used.add(choice.pid); picked.push(choice);
  }
  return picked;
}

const teamOf = (name, players, formation = '4-3-3', extra = {}) => {
  const t = { name, formation, players, mindset: 'balanced', matchesTogether: 0, ...extra };
  t.playstyle ??= DEFAULT_PLAYSTYLE[t.mindset];
  return t;
};

/** 7a0-style roll draft: roll a random squad-season, take ONE player from it into an open slot; repeat until the XI is full.
 *  expert = { chem, role, style }: also values chemistry with players already picked and the roles its playstyle needs. */
function draftRoll(world, expert = null, formation = '4-3-3') {
  const slots = FORMATIONS[formation], picked = Array(11).fill(null), used = new Set();
  const target = expert && PLAYSTYLES[expert.style];
  for (let left = 11; left;) {
    const key = sample(world.clubYears, world.rng), year = +key.split('|')[1], mates = picked.filter(Boolean);
    let best = null;
    for (const raw of world.byClubYear.get(key)) {
      if (used.has(raw.pid) || !slots.some((sl, i) => !picked[i] && raw.pos.includes(sl.pos))) continue;
      const p = { ...raw, year };
      let extra = 0, fills = false;
      if (expert) {
        if (mates.length) extra = expert.chem * mean(mates.map(q => pairChemistry(p, q).value));
        fills = target.needs.some(([roles, n]) => roles.includes(p.roles[0]) && mates.filter(q => roles.includes(q.roles[0])).length < n);
      }
      slots.forEach((sl, i) => {
        if (picked[i] || !p.pos.includes(sl.pos)) return;
        const score = p.ovr + positionPenalty(p, sl.pos) + extra + (fills && i > 0 ? expert.role : 0);
        if (!best || score > best.score) best = { p, i, score };
      });
    }
    if (best) { picked[best.i] = best.p; used.add(best.p.pid); left--; }
  }
  return picked;
}
const EXPERT_STYLES = ['tikiTaka', 'gegenpress', 'wingPlay', 'verticalPossession'];

/* ───────── managers ───────── */
const randomStyle = rng => { const ps = PLAYSTYLE_LIST[Math.floor(rng() * PLAYSTYLE_LIST.length)]; return { mindset: PLAYSTYLES[ps].mindset, playstyle: ps }; };
function manager(level, players, opp, competition, rng, name = 'X') {
  if (level === 'random') {
    const f = FORMATION_LIST[Math.floor(rng() * FORMATION_LIST.length)];
    return teamOf(name, autoArrange(players, f), f, randomStyle(rng));
  }
  if (level === 'default') return teamOf(name, autoArrange(players, '4-3-3'), '4-3-3');
  // good manager: best formation, then playstyle against the actual opponent
  return aiTactics(teamOf(name, players, '4-3-3'), opp, competition, { pickFormation: true, caution: 0 });
}

/* ══════════════════════════════════════════════════════════════════════════ */

if (run('goals')) {
  head('1. GOAL ENVIRONMENT — two equal 86-rated squads (real chemistry baseline) per competition');
  console.log('real-world targets: World Cup 2026 2.96 goals, ~23% draws | PL 25-26 2.75 goals, H/D/A 42.6/27.4/30.0');
  console.log('                    La Liga 24-25 2.62 | Bundesliga 24-25 3.13 | UCL ~3.1');
  console.log('competition      venue      goals  homeW   draw   awayW   reds/match');
  for (const comp of Object.keys(COMPETITIONS)) {
    const neutral = !!COMPETITIONS[comp].neutral;
    const r = duel(squad({ name: 'A', bonded: 3 }), squad({ name: 'B', bonded: 3 }), { competition: comp, neutral, n: 60000 });
    console.log(`${comp.padEnd(15)} ${(neutral ? 'neutral' : 'home').padEnd(9)} ${f2(r.goals)} ${pct(r.w)} ${pct(r.d)} ${pct(r.l)}    ${r.reds.toFixed(3)}`);
  }
}

if (run('curve')) {
  head('2. STRENGTH CURVE — how often does the better squad win? (UCL, neutral, +gap = all 11 players rated higher)');
  console.log('gap(ovr)  rating-gap   W      D      L     goals   pts/game  | one-off KO advance | 2-leg advance');
  for (const gap of [0, 1, 2, 3, 4, 6, 8, 10]) {
    const A = squad({ name: 'A', ovr: 86 + gap, bonded: 3 }), B = squad({ name: 'B', ovr: 86, bonded: 3 });
    const r = duel(A, B, { n: 40000 });
    const k1 = advance(A, B, { n: 12000 }), k2 = advance(A, B, { n: 12000, legs: 2 });
    console.log(`  +${String(gap).padEnd(2)}      ${f2(r.ra.overall - r.rb.overall)}   ${pct(r.w)} ${pct(r.d)} ${pct(r.l)}  ${f2(r.goals)}   ${f2(r.pts)}   |       ${pct(k1.adv)}        |   ${pct(k2.adv)}`);
  }
}

if (run('levers')) {
  head('3. HOW MUCH EACH LEVER MOVES AN EVEN MATCH (A vs an identical B, UCL, neutral, 60k matches each)');
  const B = squad({ name: 'B', bonded: 3 });
  const o0 = { n: 60000, seed: 'lev' };
  const base = duel(squad({ name: 'A', bonded: 3 }), B, o0);
  const slope = duel(squad({ name: 'A', ovr: 87, bonded: 3 }), B, o0).edge - base.edge;   // edge per +1 ovr
  console.log(`baseline: W ${pct(base.w)} D ${pct(base.d)} L ${pct(base.l)}   (+1 ovr on all 11 = +${(100 * slope).toFixed(1)} points of "win minus loss")`);
  console.log('lever                                                win%   draw%   loss%   win-loss   ≈ ovr per player');
  const show = (label, r) => console.log(`${label.padEnd(52)} ${pct(r.w)} ${pct(r.d)} ${pct(r.l)}   ${(100 * (r.edge - base.edge)).toFixed(1).padStart(6)}      ${(((r.edge - base.edge) / slope)).toFixed(2).padStart(6)}`);
  const row = (label, A, Bx = B, o = {}) => show(label, duel(A, Bx, { ...o0, ...o }));
  row('+3 ovr on every player', squad({ name: 'A', ovr: 89, bonded: 3 }));
  // B (the comparison side) already has 3 shared seasons, so every chemistry row is "vs a 3-season squad".
  row('chemistry: strangers (vs 3 seasons together)', squad({ name: 'A', bonded: 0 }));
  row('chemistry: 6 seasons + same nation (cap reached)', squad({ name: 'A', bonded: 6, nation: true }));
  row('chemistry: 10 seasons + same nation (cap: no more)', squad({ name: 'A', bonded: 10, nation: true }));
  console.log(`(chemistry is worth at most +/-${CONFIG.chem.cap} rating points, so beyond ~${Math.round(CONFIG.chem.neutral + CONFIG.chem.cap / CONFIG.chem.pointsPerChem)} team chemistry more seasons add nothing: a full XI of one core is the ceiling)`);
  // squad-vs-playstyle fit: the same squad, rated with fit ON (A) and OFF (B)
  for (const [label, plan, ps, form] of [
    ['fit 1.0: squad built for tiki-taka plays tiki-taka', 'tikiTaka', 'tikiTaka', '4-3-3'],
    ['fit 1.0: squad built for gegenpress plays gegenpress', 'gegenpress', 'gegenpress', '4-3-3'],
    ['fit ~0: squad built for low block plays tiki-taka', 'lowBlock', 'tikiTaka', '4-3-3'],
  ]) {
    const A = squad({ name: 'A', bonded: 3, plan, playstyle: ps, formation: form });
    const Bsame = squad({ name: 'A', bonded: 3, plan, playstyle: ps, formation: form });
    const r = duel(A, Bsame, { ...o0, cfgA: CONFIG, cfgB: NOFIT });
    show(`${label} (fit ${styleFitParts(A).total.toFixed(2)})`, { ...r, edge: r.edge + base.edge });
  }
  // playstyle matchup: same pair of squads, edge ON vs edge OFF
  const edgeRow = (label, a, b) => {
    const A = squad({ name: 'A', bonded: 3, playstyle: a }), Bs = squad({ name: 'B', bonded: 3, playstyle: b });
    const on = duel(A, Bs, o0), off = duel(A, Bs, { ...o0, cfg: NOEDGE });
    show(label, { ...on, edge: on.edge - off.edge + base.edge });
  };
  edgeRow('matchup: gegenpress vs tiki-taka (clear edge)', 'gegenpress', 'tikiTaka');
  edgeRow('matchup: long-ball counter vs gegenpress (clear edge)', 'longBallCounter', 'gegenpress');
  edgeRow('matchup: wing play vs low block (clear edge)', 'wingPlay', 'lowBlock');
  edgeRow('matchup: tiki-taka vs wing play (slight edge)', 'tikiTaka', 'wingPlay');
  console.log('(a clear edge is worth about 1.5 ovr, a slight one about 0.8; fit ranges -2..+2 rating points)');
  for (const m of MINDSET_LIST) row(`mindset ${m} (default playstyle, opp balanced)`, squad({ name: 'A', bonded: 3, mindset: m }));
  row('two players out of position (CB at ST, ST at CB)', (() => { const t = squad({ name: 'A', bonded: 3 }); [t.players[2], t.players[9]] = [t.players[9], t.players[2]]; return t; })());
  row('goalkeeper +5 ovr only', squad({ name: 'A', bonded: 3, ovrs: Array.from({ length: 11 }, (_, i) => (i === 0 ? 91 : 86)) }));
  const home = duel(squad({ name: 'A', bonded: 3 }), B, { ...o0, neutral: false });
  show('playing at home (league/UCL)', home);
}

if (run('formations')) {
  head('4. FORMATIONS — flat 86-rated squads vs a 4-3-3 (UCL, neutral). A formation should change the SHAPE of the game, not hand out strength');
  console.log('formation   attack  mid  defence  (rating pts from the shape)  goals/match   W      D      L    win-loss');
  const B = squad({ name: 'B', bonded: 3 });
  for (const f of FORMATION_LIST) {
    const A = squad({ name: 'A', bonded: 3, formation: f });
    const r = duel(A, B, { n: 40000, seed: 'form' });
    const p = r.ra.parts;
    console.log(`${f.padEnd(9)} ${f2(p.attack.presence)} ${f2(p.midfield.presence)} ${f2(p.defence.presence)}               ${f2(r.goals)}    ${pct(r.w)} ${pct(r.d)} ${pct(r.l)}   ${(100 * r.edge).toFixed(1).padStart(5)}`);
  }
  console.log('\nPlaystyle x formation shape bonus (+ good / - poor; each step = ±' + CONFIG.ratings.shapeFit + ' fit = ±' + (CONFIG.ratings.shapeFit * CONFIG.ratings.styleFitRange).toFixed(1) + ' rating pts)');
  console.log(''.padEnd(5) + FORMATION_LIST.map(f => f.padStart(8)).join(''));
  for (const id of PLAYSTYLE_LIST) console.log(SHORT[id].padEnd(5) + FORMATION_LIST.map(f => (E.shapeMatch(f, id) > 0 ? '+' : E.shapeMatch(f, id) < 0 ? '-' : '·').padStart(8)).join(''));
}

if (run('balance')) {
  head('5. PLAYSTYLE BALANCE — no playstyle may dominate. Average points per game vs the other 12 (UCL neutral, equal ovr, 4-3-3-ish)');
  const n = Math.round(8000 * (SCALE || 1));
  const table = (label, mk, cfg) => {
    const squads = PLAYSTYLE_LIST.map(id => mk(id));
    const pts = {}, M = {};
    for (const id of PLAYSTYLE_LIST) { pts[id] = []; M[id] = {}; }
    PLAYSTYLE_LIST.forEach((a, i) => PLAYSTYLE_LIST.forEach((b, j) => {
      if (j <= i) return;
      const r = duel(squads[i], squads[j], { n, seed: `bal${i}-${j}`, cfg });
      pts[a].push(r.pts); pts[b].push((3 * r.l + r.d)); M[a][b] = r.pts; M[b][a] = 3 * r.l + r.d;
    }));
    console.log(`\n${label}`);
    console.log('rows = playstyle, columns = opponent, cells = points per game (1.37 = even)');
    console.log('        ' + PLAYSTYLE_LIST.map(id => SHORT[id].padStart(6)).join('') + '    avg    net edge sum');
    for (const a of PLAYSTYLE_LIST) {
      const nets = PLAYSTYLE_LIST.filter(b => b !== a).reduce((s, b) => s + styleEdge(a, b), 0);
      console.log(`${SHORT[a].padEnd(7)} ` + PLAYSTYLE_LIST.map(b => (a === b ? '   ·  ' : M[a][b].toFixed(2).padStart(6))).join('') + `  ${mean(pts[a]).toFixed(2)}      ${nets >= 0 ? '+' : ''}${nets.toFixed(1)}`);
    }
    const avgs = PLAYSTYLE_LIST.map(id => mean(pts[id]));
    console.log(`spread of averages: min ${Math.min(...avgs).toFixed(2)} max ${Math.max(...avgs).toFixed(2)}  (the closer to each other, the more balanced)`);
  };
  table('A) typical squads, fit OFF — isolates matchups + mindset + tempo', id => squad({ name: id, bonded: 3, playstyle: id }), NOFIT);
  table('B) every squad built for its playstyle and played in the best shape (fit ~1.1) — real choice at the draft', id => {
    const form = PLAYSTYLES[id].formations.good[0];
    return squad({ name: id, bonded: 3, playstyle: id, plan: id, formation: form });
  }, CONFIG);
  console.log('\nStyle-vs-style edges (rows beat columns by this much; 1 = clear, 0.5 = slight)');
  console.log('        ' + PLAYSTYLE_LIST.map(k => SHORT[k].padStart(6)).join(''));
  for (const a of PLAYSTYLE_LIST) console.log(SHORT[a].padEnd(7) + ' ' + PLAYSTYLE_LIST.map(b => (styleEdge(a, b) || '·').toString().padStart(6)).join(''));
}

if (run('mindset')) {
  head('6. MINDSET IS A REAL DECISION — your best mindset depends on the gap (UCL neutral; opp balanced; default playstyle, fit AND playstyle-matchup edges off, so only the mindset itself is tested)');
  console.log('You are:            mindset           W      D      L    pts/game  one-off KO advance   2-leg advance');
  for (const gap of [-8, -4, 0, 4, 8]) {
    const label = gap === 0 ? 'even' : gap < 0 ? `underdog ${gap}` : `favourite +${gap}`;
    const B = squad({ name: 'B', ovr: 86, bonded: 3 });
    const lines = [];
    for (const m of MINDSET_LIST) {
      const A = squad({ name: 'A', ovr: 86 + gap, bonded: 3, mindset: m });
      const r = duel(A, B, { n: Math.round(30000 * (SCALE || 1)), seed: 'mind', cfg: NOEDGE }), k1 = advance(A, B, { n: Math.round(8000 * (SCALE || 1)), seed: 'mk', cfg: NOEDGE }), k2 = advance(A, B, { n: Math.round(8000 * (SCALE || 1)), legs: 2, seed: 'mk2', cfg: NOEDGE });
      lines.push({ m, r, k1, k2 });
    }
    const bestPts = Math.max(...lines.map(l => l.r.pts)), bestKo = Math.max(...lines.map(l => l.k1.adv));
    for (const { m, r, k1, k2 } of lines)
      console.log(`${label.padEnd(18)} ${m.padEnd(15)} ${pct(r.w)} ${pct(r.d)} ${pct(r.l)}   ${f2(r.pts)}${r.pts === bestPts ? '*' : ' '}      ${pct(k1.adv)}${k1.adv === bestKo ? '*' : ' '}           ${pct(k2.adv)}`);
  }
  console.log('(* = best option for that column)');

  // in-game switching: identical seed up to minute 70, then branch on the mindset change
  const evenA = squad({ name: 'A', bonded: 3 }), evenB = squad({ name: 'B', bonded: 3 });
  const rA = teamRatings(evenA, 'ucl', { cfg: NOEDGE }), rB = teamRatings(evenB, 'ucl', { cfg: NOEDGE });
  const mk = s => createMatch(evenA, evenB, { competition: 'ucl', neutral: true, seed: 'ig' + s, cfg: NOEDGE, ratings: { home: rA, away: rB } });
  const branch = (cond, seeds) => {
    const stat = Object.fromEntries(MINDSET_LIST.map(m => [m, { w: 0, d: 0, l: 0, n: 0 }]));
    for (let s = 0; s < seeds; s++) {
      const r70 = mk(s).playTo(70);
      if (!cond(r70.score[0] - r70.score[1])) continue;
      for (const m of MINDSET_LIST) {
        const mt = mk(s);
        mt.playTo(70); mt.setTactics('home', { mindset: m });
        const [x, y] = mt.playTo(90).score, st = stat[m];
        st.n++; if (x > y) st.w++; else if (x === y) st.d++; else st.l++;
      }
    }
    return stat;
  };
  for (const [title, cond] of [['A trails 0-1 at minute 70', d => d === -1], ['A leads 1-0 at minute 70', d => d === 1]]) {
    const st = branch(cond, Math.round(40000 * (SCALE || 1)));
    console.log(`\nIN-GAME (even teams): ${title}. Switch A's mindset for the last 20 minutes:`);
    console.log('mindset          matches   A wins   draw   A loses   points');
    for (const m of MINDSET_LIST) { const x = st[m]; console.log(`${m.padEnd(15)} ${String(x.n).padStart(7)}   ${pct(x.w / x.n)} ${pct(x.d / x.n)}  ${pct(x.l / x.n)}   ${((3 * x.w + x.d) / x.n).toFixed(2)}`); }
  }
}

if (run('manager')) {
  head('7. MANAGERIAL IQ — identical-quality squads, different managers (UCL, neutral). random = random formation+playstyle, default = 4-3-3 adaptive mid block, good = assistant-manager maths');
  const world = makeWorld('mgr');
  const trials = Math.round(3000 * (SCALE || 1)), rng = makeRng('mgr-sim');
  const res = {};
  for (const [a, b] of [['random', 'default'], ['random', 'good'], ['default', 'good'], ['good', 'good']]) {
    let w = 0, d = 0, l = 0;
    for (let i = 0; i < trials; i++) {
      const p1 = draftRandom(world), p2 = draftRandom(world);
      // each manager gets each squad once, so squad quality cancels out exactly
      for (const [pa, pb] of [[p1, p2], [p2, p1]]) {
        const A = manager(a, pa, teamOf('B', pb), 'ucl', rng, 'A'), B = manager(b, pb, teamOf('A', pa), 'ucl', rng, 'B');
        const [x, y] = createMatch(A, B, { competition: 'ucl', neutral: true, rng }).playTo(90).score;
        if (x > y) w++; else if (x === y) d++; else l++;
      }
    }
    res[`${a} vs ${b}`] = { w: w / (2 * trials), d: d / (2 * trials), l: l / (2 * trials) };
  }
  for (const [k, v] of Object.entries(res)) console.log(`  ${k.padEnd(18)} A wins ${pct(v.w)}   draw ${pct(v.d)}   B wins ${pct(v.l)}`);
}

if (run('draft') || run('ceiling')) {
  head('8. DRAFT SKILL + MANAGER SKILL (5 cards offered per pick). Win rates vs a rival drafting ovr-greedy with default tactics, UCL neutral, per skill preset');
  const world = makeWorld('draft');
  const rng = makeRng('draft-sim');
  const lv = { random: ['random', 'default'], ovr: ['ovr', 'default'], 'ovr+good manager': ['ovr', 'good'], 'club-core draft': ['core', 'default'], 'club-core + good manager': ['core', 'good'], 'smart draft + good manager': ['smart', 'good'], 'COACH draft + good manager': ['coach', 'good'] };
  const n = Math.round(2500 * (SCALE || 1));
  console.log('You (draft/manager)           avg ovr  team chem |  realistic win/draw/lose   |  skillful win/draw/lose    |  arcade win/draw/lose      |  mastermind win/draw/lose');
  const out = {};
  for (const [label, [how, mg]] of Object.entries(lv)) out[label] = { how, mg, res: Object.fromEntries(Object.keys(E.PRESETS).map(k => [k, [0, 0, 0]])), chem: [], ovr: [] };
  for (const [label, o] of Object.entries(out)) {
    for (let i = 0; i < n; i++) {
      const pa = o.how === 'core' ? draftCore(world) : draftGame(world, o.how), pb = draftGame(world, 'ovr');
      const opp = teamOf('B', autoArrange(pb, '4-3-3'));
      const me = manager(o.mg, pa, opp, 'ucl', rng, 'A');
      for (const [pname, cfg] of Object.entries(E.PRESETS)) {
        const [x, y] = createMatch(me, opp, { competition: 'ucl', neutral: true, rng, cfg }).playTo(90).score;
        o.res[pname][x > y ? 0 : x === y ? 1 : 2]++;
      }
      if (i < 400) { const r = teamRatings(me, 'ucl'); o.chem.push(r.chemistry); o.ovr.push(mean(me.players.map(p => p.ovr))); }
    }
  }
  for (const [label, o] of Object.entries(out)) {
    const cell = r => r.map(v => pct(v / n)).join(' ');
    console.log(`${label.padEnd(30)} ${mean(o.ovr).toFixed(1).padStart(5)}   ${mean(o.chem).toFixed(1).padStart(6)}   | ${cell(o.res.realistic)} | ${cell(o.res.skillful)} | ${cell(o.res.arcade)}`);
  }
}

if (run('upset')) {
  head('9. THE MOURINHO TEST — underdog (-3 ovr) vs a tiki-taka favourite built for it, 2-leg UCL tie (home/away). Fit ON');
  const fav = (o = {}) => squad({ name: 'F', ovr: 89, bonded: 3, playstyle: 'tikiTaka', plan: 'tikiTaka', ...o });
  const dog = (o = {}) => squad({ name: 'D', ovr: 86, bonded: 3, ...o });
  const cases = [
    ['both balanced, nothing built for anything', dog(), squad({ name: 'F', ovr: 89, bonded: 3 })],
    ['underdog: low block (squad+shape built for it)', dog({ playstyle: 'lowBlock', plan: 'lowBlock', formation: '4-5-1' }), fav()],
    ['underdog: ultra low block 5-4-1', dog({ playstyle: 'ultraLowBlock', plan: 'ultraLowBlock', formation: '5-4-1' }), fav()],
    ['underdog: catenaccio 5-3-2', dog({ playstyle: 'catenaccio', plan: 'catenaccio', formation: '5-3-2' }), fav()],
    ['underdog: short-ball counter (loses to low-block types)', dog({ playstyle: 'shortBallCounter', plan: 'shortBallCounter', formation: '4-2-3-1' }), fav()],
    ['underdog: long-ball counter (tiki-taka eats it)', dog({ playstyle: 'longBallCounter', plan: 'longBallCounter', formation: '4-4-2' }), fav()],
    ['underdog: gegenpress (press beats tiki-taka)', dog({ playstyle: 'gegenpress', plan: 'gegenpress', formation: '4-2-2-2' }), fav()],
    ['…favourite adapts to wing play vs ultra low block', dog({ playstyle: 'ultraLowBlock', plan: 'ultraLowBlock', formation: '5-4-1' }), fav({ playstyle: 'wingPlay', plan: 'wingPlay' })],
    ['underdog all-out attack (reckless)', dog({ playstyle: 'allOutAttack', plan: 'allOutAttack', formation: '4-2-4' }), fav()],
  ];
  console.log('scenario                                                  underdog advances (2 legs)   one-off match win');
  for (const [label, d, f] of cases) {
    const t = advance(d, f, { legs: 2, n: Math.round(15000 * (SCALE || 1)), neutral: false, seed: 'upset', cfg: CONFIG });
    const m = duel(d, f, { n: Math.round(25000 * (SCALE || 1)), seed: 'upset', cfg: CONFIG });
    console.log(`${label.padEnd(56)}  ${pct(t.adv)}                   ${pct(m.w)}`);
  }
}

if (run('decomp')) {
  head('10. WHAT DECIDES A MATCH?  Share of the variation in goal difference, 30,000 random matchups');
  console.log('Population: each side is a random draft (half club-core, half random), random formation / playstyle (so mindset), random venue.');
  const world = makeWorld('decomp');
  const rng = makeRng('decomp-sim');
  const ka = CONFIG.match.kAttackDefence, km = CONFIG.match.kMidfield, ks = CONFIG.ratings.keeperShare, mm = CONFIG.match;
  const mk = () => {
    const f = FORMATION_LIST[Math.floor(rng() * FORMATION_LIST.length)];
    const players = rng() < 0.5 ? draftRandom(world, f) : draftCore(world, f);
    return teamOf('T', players, f, randomStyle(rng));
  };
  const formDraw = () => (rng() < mm.wildChance ? (rng() < 0.5 ? -1 : 1) * mm.wildSize : gaussR(rng) * mm.formSd);
  const T = [], parts = { quality: [], 'formation shape': [], chemistry: [], 'squad+shape fit': [], 'playstyle matchup': [], mindset: [], 'home advantage': [], 'match-day form': [] };
  const gd = [], xgd = [];
  const N = Math.round(30000 * (SCALE || 1));
  for (let i = 0; i < N; i++) {
    const A = mk(), B = mk(), homeA = rng() < 0.5;
    const xa = explainRatings(A, 'ucl'), xb = explainRatings(B, 'ucl');
    const comp = k => ka * ((xa.attack[k] + xa.defence[k]) - (xb.attack[k] + xb.defence[k])) + 2 * km * (xa.midfield[k] - xb.midfield[k]);
    const e = styleEdge(A.playstyle, B.playstyle);
    const fa = formDraw(), fb = formDraw(), ga = gaussR(rng) * mm.keeperFormSd, gb = gaussR(rng) * mm.keeperFormSd;
    const row = {
      quality: comp('quality'), 'formation shape': comp('presence'), chemistry: comp('chemistry'), 'squad+shape fit': comp('fit'),
      'playstyle matchup': Math.log((1 + mm.styleEdge * e) / (1 - mm.styleEdge * e)),
      mindset: Math.log((MINDSETS[A.mindset][0] * MINDSETS[B.mindset][1]) / (MINDSETS[B.mindset][0] * MINDSETS[A.mindset][1])),
      'home advantage': (homeA ? 1 : -1) * Math.log(COMPETITIONS.ucl.home / COMPETITIONS.ucl.away),
      'match-day form': (2 * ka + 2 * km) * (fa - fb) + ka * ks * (ga - gb),
    };
    let tot = 0; for (const k in row) { parts[k].push(row[k]); tot += row[k]; }
    T.push(tot);
    const r = createMatch(homeA ? A : B, homeA ? B : A, { competition: 'ucl', neutral: false, rng }).playTo(90);
    const d = homeA ? r.score[0] - r.score[1] : r.score[1] - r.score[0];
    const x = homeA ? r.xg[0] - r.xg[1] : r.xg[1] - r.xg[0];
    gd.push(d); xgd.push(x);
  }
  const noise = gd.map((d, i) => d - xgd[i]);
  const luck = variance(noise) / variance(gd);
  const varT = variance(T);
  const shares = Object.fromEntries(Object.keys(parts).map(k => [k, cov(parts[k], T) / varT]));
  console.log(`\nfinishing luck + game-state noise: ${pct(luck)} of all variation in goal difference`);
  console.log('factor                                    share of total   (share of the non-luck part)');
  for (const [k, v] of Object.entries(shares).sort((a, b) => b[1] - a[1]))
    console.log(`  ${k.padEnd(42)} ${pct(v * (1 - luck))}        ${pct(v)}`);
  const mine = ['quality', 'chemistry', 'squad+shape fit', 'playstyle matchup', 'formation shape', 'mindset'];
  const sum = mine.reduce((s, k) => s + shares[k], 0);
  console.log('\nOf what the PLAYER controls: ' + mine.map(k => `${k} ${(100 * shares[k] / sum).toFixed(0)}%`).join(' | '));
  const c = []; for (let i = 0; i < 400; i++) c.push(teamChemistry(mk()).score); c.sort((a, b) => a - b);
  console.log(`\nteam chemistry spread across these drafts: p10 ${c[40].toFixed(0)}  median ${c[200].toFixed(0)}  p90 ${c[360].toFixed(0)}`);
}

if (run('league')) {
  head('11. LEAGUE SEASONS — 20 teams from ovr-greedy drafts, every team picks its own formation+playstyle in blind mode (steady prior), 40 seasons per league');
  const world = makeWorld('league');
  const targets = { premierLeague: 'PL 25-26: 2.75 goals, H/D/A 42.6/27.4/30.0', laLiga: 'La Liga 24-25: 2.62 goals, 45/26/29', bundesliga: 'Bundesliga 24-25: 3.13 goals' };
  for (const comp of ['premierLeague', 'laLiga', 'bundesliga']) {
    let goals = 0, hw = 0, dr = 0, aw = 0, games = 0, champPts = [], bestWins = 0, lastPts = [], rankCorr = [];
    const mindsets = {};
    const S = Math.round(40 * (SCALE || 1));
    for (let s = 0; s < S; s++) {
      const teams = Array.from({ length: 20 }, (_, i) => {
        const t = teamOf('T' + i, autoArrange(draftGame(world, 'ovr'), '4-3-3'));
        return aiTactics(t, teamOf('x', t.players), comp, { pickFormation: true, blind: true });
      });
      teams.forEach(t => { mindsets[t.mindset] = (mindsets[t.mindset] || 0) + 1; });
      const power = teams.map(t => teamRatings(t, comp).overall);
      const { table, fixtures } = simulateLeague(teams, { competition: comp, seed: `L${comp}${s}` });
      for (const f of fixtures) { games++; goals += f.score[0] + f.score[1]; if (f.score[0] > f.score[1]) hw++; else if (f.score[0] === f.score[1]) dr++; else aw++; }
      champPts.push(table[0].Pts); lastPts.push(table[19].Pts);
      if (table[0].i === power.indexOf(Math.max(...power))) bestWins++;
      const rankStrength = power.map((p, i) => [p, i]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
      const pos = Object.fromEntries(table.map((r, k) => [r.i, k]));
      const sx = rankStrength.map((i, k) => k), sy = rankStrength.map(i => pos[i]);
      rankCorr.push(cov(sx, sy) / Math.sqrt(variance(sx) * variance(sy)));
    }
    console.log(`${comp.padEnd(14)} goals ${(goals / games).toFixed(2)}  H/D/A ${pct(hw / games)} ${pct(dr / games)} ${pct(aw / games)} | champion ${mean(champPts).toFixed(0)} pts, bottom ${mean(lastPts).toFixed(0)} pts | strongest squad wins title ${pct(bestWins / S)} | strength-vs-finish corr ${mean(rankCorr).toFixed(2)}`);
    const nT = Object.values(mindsets).reduce((a, b) => a + b, 0);
    console.log(`               target: ${targets[comp]}   | AI mindsets: ${Object.entries(mindsets).map(([k, v]) => `${k} ${(100 * v / nT).toFixed(0)}%`).join(', ')}`);
  }

  head('11b. LEAGUE WITH REAL-STYLE INEQUALITY — 20 flat squads, ovr ~ Normal(82, sd), 60 seasons (PL, home/away, chemistry 3 seasons)');
  console.log('real leagues: champion usually 80-100 pts, bottom club 20-35 pts, strongest squad wins the title in roughly a third to a half of seasons');
  for (const sd of [3, 4, 5]) {
    const rng = makeRng('tier' + sd);
    let champ = [], bottom = [], best = 0, top4 = 0;
    const S = 60;
    for (let s = 0; s < S; s++) {
      const ovrs = Array.from({ length: 20 }, () => Math.max(70, Math.min(95, 82 + gaussR(rng) * sd)));
      const teams = ovrs.map((o, i) => squad({ name: 'T' + i, ovr: Math.round(o * 10) / 10, bonded: 3 }));
      const { table } = simulateLeague(teams, { competition: 'premierLeague', seed: `tier${sd}-${s}` });
      champ.push(table[0].Pts); bottom.push(table[19].Pts);
      const order = ovrs.map((o, i) => [o, i]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
      if (table[0].i === order[0]) best++;
      if (table.slice(0, 4).some(r => r.i === order[0])) top4++;
    }
    console.log(`sd ${sd}: champion ${mean(champ).toFixed(0)} pts, bottom ${mean(bottom).toFixed(0)} pts | strongest squad wins title ${pct(best / S)}, finishes top 4 ${pct(top4 / S)}`);
  }
}

if (run('presets')) {
  head('12. THE SKILL-vs-SURPRISE DIAL — same engine, four presets (UCL, neutral). gap = rating edge of the better side (all 11 players)');
  console.log('preset      gap  better side wins / draw / loses   2-leg tie advance   | underdog(-4) wins a match');
  for (const [name, cfg0] of Object.entries(E.PRESETS)) {
    const cfg = { ...cfg0, ratings: NOFIT.ratings };
    for (const gap of [2, 4, 6, 8, 10]) {
      const A = squad({ name: 'A', ovr: 86 + gap, bonded: 3 }), B = squad({ name: 'B', ovr: 86, bonded: 3 });
      const r = duel(A, B, { n: Math.round(40000 * (SCALE || 1)), cfg }), t = advance(A, B, { n: Math.round(10000 * (SCALE || 1)), legs: 2, cfg });
      const dog = gap === 4 ? duel(B, A, { n: Math.round(40000 * (SCALE || 1)), cfg }).w : null;
      console.log(`${(gap === 2 ? name : '').padEnd(11)} +${String(gap).padEnd(3)}   ${pct(r.w)}  ${pct(r.d)}  ${pct(r.l)}        ${pct(t.adv)}          ${dog === null ? '' : pct(dog)}`);
    }
  }
}

if (run('misc')) {
  head('13. SMALL THINGS — shootouts, red cards, penalties, extra time');
  const A = squad({ name: 'A', ovr: 86, bonded: 3 }), B = squad({ name: 'B', ovr: 86, bonded: 3 });
  const r = duel(A, B, { n: 100000, seed: 'misc' });
  const rng = makeRng('misc-ko');
  let et = 0, pens = 0, n = 30000, penEvents = 0;
  for (let i = 0; i < n; i++) {
    const m = createMatch(A, B, { competition: 'ucl', neutral: true, rng, cfg: NOFIT });
    const r90 = m.playTo(90);
    for (const e of r90.events) if (e.type === 'goal' && e.penalty || e.type === 'penaltyMissed') penEvents++;
    if (r90.score[0] === r90.score[1]) { et++; const r120 = m.playTo(120); if (r120.score[0] === r120.score[1]) pens++; }
  }
  console.log(`equal teams, 90 minutes: ${pct(r.d)} draws | red cards per match ${r.reds.toFixed(3)} | penalties awarded per match ${(penEvents / n).toFixed(2)}`);
  console.log(`knockout, equal teams: ${pct(et / n)} go to extra time, ${pct(pens / n)} to penalties`);
  const strong = squad({ name: 'S', ovr: 92 }), weak = squad({ name: 'W', ovr: 82 });
  let sw = 0, total = 0;
  for (let i = 0; i < 20000; i++) { const [a, b] = penaltyShootout(strong, weak, rng); if (a > b) sw++; total++; }
  console.log(`shootout: team with +10 ovr everywhere wins ${pct(sw / total)} (a shootout should stay close to a coin flip)`);

  console.log('\nSquad-fit matrix (squad role part only, 4-3-3): rows = how the squad was built, columns = the playstyle you try to play with it');
  console.log('built for'.padEnd(9) + PLAYSTYLE_LIST.map(k => SHORT[k].padStart(6)).join(''));
  for (const built of PLAYSTYLE_LIST) {
    const sq = squad({ name: 'F', plan: built });
    console.log(SHORT[built].padEnd(9) + PLAYSTYLE_LIST.map(k => styleFitParts({ ...sq, mindset: PLAYSTYLES[k].mindset, playstyle: k }).squad.toFixed(2).padStart(6)).join(''));
  }
}

if (run('expert')) {
  head('14. HIGH FOOTBALL IQ vs CASUAL PLAYER — 7a0-style roll draft (roll a squad-season, take one player), UCL neutral');
  console.log('casual = best ovr each roll, 4-3-3, default tactics. expert = drafts chemistry + roles, picks formation/playstyle vs THIS opponent, changes tactics at 70 min');
  const n = Math.round(1500 * (SCALE || 1));
  console.log('you                              avg ovr  chem |  realistic win/draw/lose   |  skillful win/draw/lose    |  arcade win/draw/lose      |  mastermind win/draw/lose');
  for (const [label, smartDraft, smartManager] of [['casual', false, false], ['expert manager only', false, true], ['EXPERT draft + manager', true, true]]) {
    const world = makeWorld('expert'), rng = makeRng('expert-sim');
    const res = Object.fromEntries(Object.keys(E.PRESETS).map(k => [k, [0, 0, 0]])), ovr = [], chem = [];
    for (let i = 0; i < n; i++) {
      const mine = draftRoll(world, smartDraft ? { chem: 25, role: 3, style: sample(EXPERT_STYLES, world.rng) } : null), opp = teamOf('B', draftRoll(world));
      let me = teamOf('A', mine), swap = null;
      if (smartManager) {
        me = manager('good', mine, opp, 'ucl', rng, 'A');
        const all = adviseTactics(me, opp, { top: 99 });
        swap = { behind: all.find(o => o.mindset === 'ultraAttacking').playstyle, ahead: all.find(o => o.mindset === 'defensive').playstyle };
      }
      for (const [name, cfg] of Object.entries(E.PRESETS)) {
        const m = createMatch(me, opp, { competition: 'ucl', neutral: true, rng, cfg });
        if (swap) { const [x, y] = m.playTo(70).score; if (x !== y) m.setTactics('home', { playstyle: x < y ? swap.behind : swap.ahead }); }
        const [x, y] = m.playTo(90).score;
        res[name][x > y ? 0 : x === y ? 1 : 2]++;
      }
      if (i < 300) { ovr.push(mean(me.players.map(p => p.ovr))); chem.push(teamChemistry(me).score); }
    }
    console.log(`${label.padEnd(32)} ${mean(ovr).toFixed(1).padStart(5)}  ${mean(chem).toFixed(0).padStart(4)} | ${Object.values(res).map(r => r.map(v => pct(v / n)).join(' ')).join('  | ')}`);
  }
}

if (run('speed')) {
  head('SPEED');
  const A = squad({ name: 'A', bonded: 3 }), B = squad({ name: 'B', bonded: 3 });
  let t = Date.now();
  for (let i = 0; i < 2000; i++) aiTactics(A, B, 'ucl', { pickFormation: true });
  console.log(`aiTactics with every formation x playstyle (195 options): ${((Date.now() - t) / 2000).toFixed(2)} ms per call`);
  t = Date.now();
  const rng = makeRng('s'); for (let i = 0; i < 20000; i++) createMatch(A, B, { rng }).playTo(90);
  console.log(`20000 matches: ${Date.now() - t} ms`);
}export { makeWorld, draftRandom, draftCore, draftGame, draftRoll, EXPERT_STYLES, teamOf, manager, squad };
