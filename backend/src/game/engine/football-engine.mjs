/**
 * football-engine.mjs — chemistry + match simulation for a football drafting game.
 * Zero dependencies. Works in the browser or Node 18+.
 *
 * CARD  { id, pid, name, year, ovr, pos:['RW','ST'], roles:['creator'], school, nation, lang, iq,
 *         history:[{ team:'barcelona', year:2010 }, { team:'ARG', year:2010, nat:true }] }
 *         pid     = the PERSON (same for Messi 2010 and Messi 2022). This matters most.
 *         year    = the edition drafted (a 2009-10 season is year 2010).
 *         history = every squad the person was in. Build it with buildHistories() from squads you already store.
 *         roles   = keeper | stopper | builder | winner | runner | creator | wide | finisher | target
 *         school  = optional: possession | press | counter | lowblock | direct | wings
 * TEAM  { name, formation:'4-3-3', players:[11 cards, in formation slot order],
 *         mindset:'balanced', playstyle:'adaptiveMidBlock', matchesTogether:0 }
 *
 * THE TACTICS MENU (identical to the game UI)
 *   Formation and playstyle catalogs follow the game setup menus.
 *   5  mindsets   : ultraDefensive | defensive | balanced | attacking | ultraAttacking
 *   38 playstyles: each belongs to one mindset. Call playstylesFor(mindset) for its choices.
 *   Changing the mindset resets the playstyle to that mindset's default.
 *
 * QUICK START
 *   const team   = { name:'Me', formation:'4-3-3', players: autoArrange(eleven, '4-3-3'), mindset:'attacking', playstyle:'tikiTaka' };
 *   const rating = teamRatings(team, 'ucl');            // attack / midfield / defence / chemistry / parts
 *   const odds   = predict(team, rival, { competition:'ucl' });
 *   const match  = createMatch(team, rival, { competition:'ucl', seed:'final-1' });
 *   match.playTo(45); match.setTactics('home', { mindset:'defensive' }); match.playTo(90);
 *   const tie    = playTie(team, rival, { legs:2, competition:'ucl' });
 *   const advice = adviseTactics(team, rival, { competition:'ucl', formations:FORMATION_LIST });  // assistant manager
 */

import { calculateChemistry, chemistryRatingOffset } from '../../../../frontend/src/config/chemistry.ts';
import { FORMATIONS as draftFormations } from '../../../../frontend/src/config/brand.ts';
import { ADDITIONAL_PLAYSTYLES, enginePlaystyleId } from '../../../../frontend/src/config/tacticalPlaystyles.ts';
import expandedCalibration from '../../../db/reference/expanded-playstyle-calibration.json' with { type: 'json' };
import { squadAttributeFit } from './tactical-attributes.mjs';
import { formationSuitability } from './tactical-shapes.mjs';

export const expandedStyleBaselines = expandedCalibration;

export const CONFIG = {
  chem: {
    nationWeight: 0.7,     // one shared national-team tournament, relative to one club season
    memoryFloor: 0.55,     // understanding never fades below this share
    memoryYears: 4,
    futureDiscount: 0.5,   // seasons played together AFTER both drafted editions
    saturation: 3.5,       // weighted seasons to reach ~63% of full familiarity
    matchesPerSeason: 40,  // games in your campaign that equal one season together
    baseFit: 0.30,
    sameSchool: 0.10,
    eliteReading: 0.10,    // elite players read each other faster
    sameNation: 0.10,
    sameLanguage: 0.05,
    neutral: 41,           // team chemistry that gives no bonus and no penalty: set it with calibrateToPool()
    pointsPerChem: 0.12,   // rating points per chemistry point away from neutral
    cap: 4,
    partnerships: {},      // curated duos: { [partnershipKey('xavi','iniesta')]: 0.05 }
  },
  ratings: {
    presenceValue: 1.2,    // rating points per extra "body" a formation puts in a line
    styleFitRange: 4,      // fit 0..1 maps to -2..+2 rating points
    shapeFit: 0.10,        // a formation that suits the playstyle adds / a bad one removes this much fit (0..1 scale)
    keeperShare: 0.25,
    fitMinSpan: 0.35,      // stops easy playstyles (almost every squad meets their needs) paying a full bonus for free
    // raw role-match of a TYPICAL squad per playstyle (so a typical squad scores fit 0.5 = no bonus, no penalty).
    // These numbers come from calibrateToPool() on a synthetic pool of 4,500 casual drafts over all 15 formations.
    // They depend on YOUR cards: run calibrateToPool(randomDrafts, { apply: true }) once on your real data and paste the result here.
    styleBase: { ...expandedStyleBaselines.pooled,
      ultraLowBlock: 0.57, catenaccio: 0.79, lowBlock: 0.75, longBallCounter: 0.67, adaptiveMidBlock: 0.93,
      shortBallCounter: 0.79, wideBuildUp: 0.66, tikiTaka: 0.24, verticalPossession: 0.74, wingPlay: 0.56,
      highLine: 0.75, gegenpress: 0.54, allOutAttack: 0.67 },
  },
  match: {
    kAttackDefence: 0.045,
    kMidfield: 0.020,
    styleEdge: 0.10,
    formSd: 2.0,           // normal match-day swing, rating points
    wildChance: 0.06,      // rare "out of nowhere" night, same odds for everyone
    wildSize: 6,
    keeperFormSd: 4,
    redPerTeam: 0.07,      // red cards per team per 90 minutes
    redOwn: 0.67,          // your scoring rate per red card you got
    redOpp: 1.25,          // your scoring rate per red card the opponent got
    penaltyPerTeam: 0.14,
    penaltyScore: 0.82,
    shootoutScore: 0.75,
    shootoutKicker: 0.002, // conversion change per ovr point of the kicker above 85
    shootoutKeeper: 0.003, // conversion change per ovr point of the keeper above 85
    stateAfter: 60,        // minute from which the scoreline changes behaviour
    leading: 0.968,        // sits back (x0.88) but chasers leave space (x1.10)
    trailing: 1.0925,      // pushes up (x1.15) but the leader parks (x0.95)
    switchGrace: 0.75,     // in-match changes: share of a lost squad-fit that is forgiven late on (a team can hold a new plan briefly)
  },
};

/**
 * Four dials.
 *   skill    how much rating gaps (player quality, chemistry) matter           1 = real football
 *   surprise how big match-day form swings and out-of-nowhere nights are       1 = real football, 0.5 = half as wild
 *   tactics  how much the manager's choices matter: squad-vs-playstyle fit and playstyle counters   1 = real football
 *   chemistry how much team chemistry is worth, on top of `skill`                 1 = real football
 * Finishing luck (Poisson goals) is NOT touched by any dial: it is the "football is cruel" floor that keeps upsets alive.
 * Example: createMatch(a, b, { cfg: PRESETS.skillful })
 */
export function tuneConfig({ skill = 1, surprise = 1, tactics = 1, chemistry = 1 } = {}, base = CONFIG) {
  return { ...base,
    chem: { ...base.chem, pointsPerChem: base.chem.pointsPerChem * chemistry, cap: base.chem.cap * chemistry },
    ratings: { ...base.ratings, styleFitRange: base.ratings.styleFitRange * tactics },
    match: { ...base.match,
      kAttackDefence: base.match.kAttackDefence * skill, kMidfield: base.match.kMidfield * skill,
      styleEdge: base.match.styleEdge * tactics, formSd: base.match.formSd * surprise,
      wildChance: base.match.wildChance * surprise } };
}

export const COMPETITIONS = {
  // goals = baseline goals per team per 90' for two equal sides. Real goals per match the sim is aimed at:
  // World Cup 2026 2.96, Euro 2024 2.29, Copa America 2024 2.19, UCL ~3.1, Premier League 2025-26 2.75,
  // La Liga 2.6, Bundesliga 3.1, Serie A 2025-26 2.43, Ligue 1 2025-26 2.82.
  worldCup:      { goals: 1.38, home: 1.00, away: 1.00, chemWeight: 1.2, neutral: true },
  euro:          { goals: 1.07, home: 1.00, away: 1.00, chemWeight: 1.2, neutral: true },
  copaAmerica:   { goals: 1.02, home: 1.00, away: 1.00, chemWeight: 1.2, neutral: true },
  ucl:           { goals: 1.49, home: 1.10, away: 0.91, chemWeight: 1.0 },
  archiveLeague: { goals: 1.36, home: 1.10, away: 0.91, chemWeight: 1.0 },
  premierLeague: { goals: 1.30, home: 1.10, away: 0.91, chemWeight: 1.0 },
  laLiga:        { goals: 1.24, home: 1.11, away: 0.90, chemWeight: 1.0 },
  bundesliga:    { goals: 1.47, home: 1.10, away: 0.91, chemWeight: 1.0 },
  serieA:        { goals: 1.13, home: 1.10, away: 0.91, chemWeight: 1.0 },
  ligue1:        { goals: 1.31, home: 1.10, away: 0.91, chemWeight: 1.0 },
};

/* ───────────── positions and formations ───────────── */

const EDGES_POS = [
  ['CB','RB'],['CB','LB'],['CB','CDM'],['RB','RWB'],['LB','LWB'],['RWB','RM'],['LWB','LM'],
  ['RM','RW'],['LM','LW'],['CDM','CM'],['CM','CAM'],['CM','RM'],['CM','LM'],['CAM','CF'],
  ['CAM','RW'],['CAM','LW'],['CF','ST'],['RW','ST'],['LW','ST'],
];
const MIRROR = { RB:'LB', LB:'RB', RWB:'LWB', LWB:'RWB', RM:'LM', LM:'RM', RW:'LW', LW:'RW' };
// near-identical jobs: a small penalty instead of the full one-step penalty
const CLOSE = [['RB','RWB'],['LB','LWB'],['RM','RW'],['LM','LW'],['ST','CF'],['CM','CDM'],['CM','CAM']];
const isClose = (a, b) => CLOSE.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

const positionDistances = new Map();
function graphDistance(from, to) {
  if (from === to) return 0;
  const key = from + '|' + to;
  const known = positionDistances.get(key);
  if (known !== undefined) return known;
  let frontier = [from];
  const seen = new Set(frontier);
  for (let d = 1; frontier.length; d++) {
    const next = [];
    for (const p of frontier) for (const [a, b] of EDGES_POS) {
      const q = a === p ? b : b === p ? a : null;
      if (!q || seen.has(q)) continue;
      if (q === to) {
        positionDistances.set(key, d);
        positionDistances.set(to + '|' + from, d);
        return d;
      }
      seen.add(q); next.push(q);
    }
    frontier = next;
  }
  return 9;
}

/** Rating points lost (<= 0) by playing `card` in `slotPos`. */
export function positionPenalty(card, slotPos) {
  if (card.pos[0] === slotPos) return 0;
  if (card.pos.includes(slotPos)) return -1;                                   // listed secondary position
  if (card.pos.includes('GK') || slotPos === 'GK') return -40;
  if (card.pos.some(p => MIRROR[p] === slotPos)) return -3;                    // same job, other flank
  if (card.pos.some(p => isClose(p, slotPos))) return -2;                      // RB at RWB, CM at CDM...
  if (card.pos.some(p => MIRROR[p] && isClose(MIRROR[p], slotPos))) return -4; // other flank AND close job
  const d = Math.min(...card.pos.map(p => graphDistance(p, slotPos)));
  return d === 1 ? -4 : d === 2 ? -8 : -14;
}

const S = (pos, x, y) => ({ pos, x, y });
const GK = S('GK', 50, 5);
const BACK4 = [S('RB',85,25), S('CB',62,20), S('CB',38,20), S('LB',15,25)];
const BACK3 = [S('CB',70,20), S('CB',50,18), S('CB',30,20)];
const BACK5 = [S('RWB',88,32), ...BACK3, S('LWB',12,32)];

// x: 0 = left touchline, 100 = right. y: 0 = own goal line, 100 = opponent goal line. Same order as the game UI.
const originalFormations = {
  '4-3-3':   [GK, ...BACK4, S('CDM',50,40), S('CM',68,52), S('CM',32,52), S('RW',82,75), S('ST',50,82), S('LW',18,75)],
  '4-4-2':   [GK, ...BACK4, S('RM',84,52), S('CM',62,48), S('CM',38,48), S('LM',16,52), S('ST',60,80), S('ST',40,80)],
  '4-2-3-1': [GK, ...BACK4, S('CDM',62,40), S('CDM',38,40), S('RW',82,65), S('CAM',50,63), S('LW',18,65), S('ST',50,83)],
  '4-2-4':   [GK, ...BACK4, S('CM',62,45), S('CM',38,45), S('RW',82,74), S('ST',60,84), S('ST',40,84), S('LW',18,74)],
  '3-5-2':   [GK, ...BACK3, S('RWB',88,45), S('CM',65,52), S('CDM',50,40), S('CM',35,52), S('LWB',12,45), S('ST',60,80), S('ST',40,80)],
  '5-3-2':   [GK, ...BACK5, S('CM',68,50), S('CDM',50,43), S('CM',32,50), S('ST',60,78), S('ST',40,78)],
  '4-5-1':   [GK, ...BACK4, S('RM',84,55), S('CM',66,50), S('CDM',50,40), S('CM',34,50), S('LM',16,55), S('ST',50,80)],
  '3-4-3':   [GK, ...BACK3, S('RM',85,50), S('CM',60,48), S('CM',40,48), S('LM',15,50), S('RW',78,76), S('ST',50,83), S('LW',22,76)],
  '4-1-4-1': [GK, ...BACK4, S('CDM',50,36), S('RM',84,55), S('CM',62,52), S('CM',38,52), S('LM',16,55), S('ST',50,82)],
  '4-3-1-2': [GK, ...BACK4, S('CDM',50,40), S('CM',68,50), S('CM',32,50), S('CAM',50,64), S('ST',60,82), S('ST',40,82)],
  '4-2-2-2': [GK, ...BACK4, S('CDM',62,40), S('CDM',38,40), S('CAM',72,62), S('CAM',28,62), S('ST',60,82), S('ST',40,82)],
  '5-4-1':   [GK, ...BACK5, S('RM',80,52), S('CM',60,48), S('CM',40,48), S('LM',20,52), S('ST',50,80)],
  '3-4-2-1': [GK, ...BACK3, S('RWB',88,42), S('CM',60,45), S('CM',40,45), S('LWB',12,42), S('CAM',66,66), S('CAM',34,66), S('ST',50,82)],
  '3-3-1-3': [GK, ...BACK3, S('CM',68,44), S('CDM',50,38), S('CM',32,44), S('CAM',50,62), S('RW',80,76), S('ST',50,84), S('LW',20,76)],
  '4-3-2-1': [GK, ...BACK4, S('CM',66,46), S('CDM',50,40), S('CM',34,46), S('CAM',66,64), S('CAM',34,64), S('ST',50,82)],
};
export const LEGACY_FORMATION_LIST = Object.keys(originalFormations);
export const FORMATIONS = {
  ...originalFormations,
  ...Object.fromEntries(Object.entries(draftFormations).filter(([id])=>!Object.hasOwn(originalFormations,id)||id==='4-2-2-2'||id==='4-3-1-2')
    .map(([id,{slots}])=>[id,slots.map(({role,x,y})=>S(role==='DM'?'CDM':role==='AM'?'CAM':role,x,100-y))])),
};
export const expandedTacticsVersion = 5;
export const cupReplayCalibrationVersion = 6;
export const uclPlaystyleCalibrationVersion = 7;
export const attributeFitVersion = 8;
export const gegenpressRebalanceVersion = 9;
export const contextualTacticsVersion = 10;
export const historicalCampaignTacticsVersion = 11;
export const leagueTacticsFallbackVersion = 12;
export const internationalCupCalibrationVersion = 13;
export const internationalCupDrawCalibrationVersion = 14;
export const tacticsEngineVersion = internationalCupDrawCalibrationVersion;
export const FORMATION_LIST = Object.keys(FORMATIONS);

// how much each position contributes to [attack, midfield, defence]
export const LINE = {
  GK:[0,0,0], CB:[0.05,0.15,1], RB:[0.3,0.35,0.75], LB:[0.3,0.35,0.75], RWB:[0.45,0.5,0.6], LWB:[0.45,0.5,0.6],
  CDM:[0.15,0.9,0.7], CM:[0.45,1,0.4], CAM:[0.8,0.75,0.15], RM:[0.6,0.7,0.35], LM:[0.6,0.7,0.35],
  RW:[0.9,0.35,0.1], LW:[0.9,0.35,0.1], CF:[0.95,0.4,0.05], ST:[1,0.15,0.05],
};
const formationsOf = cfg => cfg.formations ?? FORMATIONS;
const arrange = (players, formation, cfg) => cfg.arrange?.(players, formation) ?? autoArrange(players, formation, { cfg });
const presence = slots => [0,1,2].map(i => slots.reduce((s, sl) => s + LINE[sl.pos][i], 0));
/**
 * Rating points a formation's shape adds to [attack, midfield, defence]. Re-centred so that a formation can only
 * MOVE strength between the lines (4-2-4: more attack, less defence) and never adds or removes overall strength.
 */
function presenceEdge(formation, cfg) {
  const ka = cfg.match.kAttackDefence, km = cfg.match.kMidfield, ks = cfg.ratings.keeperShare;
  const formations = formationsOf(cfg), reference = presence(formations['4-3-3']);
  const d = presence(formations[formation]).map((v, i) => cfg.ratings.presenceValue * (v - reference[i]));
  const def = d[2] * (1 - ks);                               // what the defence line actually receives
  const mean = (ka * d[0] + 2 * km * d[1] + ka * def) / (2 * ka + 2 * km);   // same weights as strength()
  return [d[0] - mean, d[1] - mean, (def - mean) / (1 - ks)];
}

/* ───────────── mindsets and playstyles ───────────── */

// [multiplier on your goals, multiplier on opponent's goals]
export const MINDSETS = {
  ultraDefensive: [0.62, 0.66],
  defensive:      [0.82, 0.81],
  balanced:       [1.00, 1.00],
  attacking:      [1.19, 1.18],
  ultraAttacking: [1.34, 1.45],
};
const MINDSET_ALIAS = { allOut: 'ultraAttacking', ultraAttack: 'ultraAttacking' };

/**
 * Every playstyle: which mindset menu it sits in, what squad it needs, which formations suit it.
 *   needs      [[roles, how many], ...]  the XI's outfield players are checked against this (see styleFit)
 *   school     card.school that gets a small bonus (and chemistry bonus between schoolmates)
 *   tempo      goal volume of the match, both teams (+ = open game, - = few chances)
 *   aggression red-card risk multiplier
 *   formations good / poor shapes: +/- CONFIG.ratings.shapeFit on the 0..1 fit scale
 */
const originalPlaystyles = {
  // ── ultra defensive ──
  ultraLowBlock: { name: 'Ultra Low Block', mindset: 'ultraDefensive', school: 'lowblock', tempo: -0.07, aggression: 0.9,
    needs: [[['stopper'], 4], [['winner'], 3], [['runner', 'target', 'finisher'], 2]],
    formations: { good: ['5-4-1', '5-3-2', '4-5-1'], poor: ['4-2-4', '3-3-1-3', '3-4-3'] } },
  catenaccio: { name: 'Catenaccio', mindset: 'ultraDefensive', school: 'lowblock', tempo: -0.02, aggression: 1.1,
    needs: [[['stopper'], 3], [['winner', 'builder'], 2], [['finisher', 'wide'], 2], [['runner'], 1]],
    formations: { good: ['5-3-2', '3-5-2', '5-4-1'], poor: ['4-2-4', '3-3-1-3', '4-2-2-2'] } },
  // ── defensive ──
  lowBlock: { name: 'Low Block', mindset: 'defensive', school: 'lowblock', tempo: -0.04, aggression: 1,
    needs: [[['stopper'], 3], [['winner'], 2], [['runner', 'finisher', 'target'], 3]],
    formations: { good: ['4-5-1', '4-1-4-1', '4-4-2'], poor: ['4-2-4', '3-3-1-3', '3-4-3'] } },
  longBallCounter: { name: 'Long-Ball Counter', mindset: 'defensive', school: 'direct', tempo: 0.02, aggression: 1,
    needs: [[['target'], 2], [['wide', 'runner'], 4], [['winner', 'stopper'], 4]],
    formations: { good: ['4-4-2', '5-3-2', '4-2-3-1'], poor: ['4-3-2-1', '3-4-2-1', '4-1-4-1'] } },
  // ── balanced ──
  adaptiveMidBlock: { name: 'Adaptive Mid Block', mindset: 'balanced', school: 'counter', tempo: 0, aggression: 1,
    needs: [[['winner', 'runner', 'builder'], 4], [['stopper'], 2], [['creator', 'finisher', 'wide'], 3]],
    formations: { good: ['4-2-3-1', '4-1-4-1', '4-4-2'], poor: ['4-2-4', '3-3-1-3', '5-4-1'] } },
  shortBallCounter: { name: 'Short-Ball Counter', mindset: 'balanced', school: 'counter', tempo: 0.01, aggression: 1,
    needs: [[['runner', 'wide'], 4], [['creator', 'builder'], 2], [['finisher'], 2], [['winner', 'stopper'], 2]],
    formations: { good: ['4-3-3', '4-2-3-1', '3-4-3'], poor: ['5-4-1', '5-3-2', '4-5-1'] } },
  wideBuildUp: { name: 'Wide Build-Up', mindset: 'balanced', school: 'wings', tempo: 0, aggression: 1,
    needs: [[['wide'], 3], [['builder', 'creator'], 2], [['runner'], 2], [['target', 'finisher'], 1]],
    formations: { good: ['3-5-2', '3-4-2-1', '4-4-2'], poor: ['4-3-1-2', '4-2-2-2', '4-3-2-1'] } },
  // ── attacking ──
  tikiTaka: { name: 'Tiki-Taka', mindset: 'attacking', school: 'possession', tempo: -0.03, aggression: 1,
    needs: [[['creator', 'builder'], 6]],
    formations: { good: ['4-3-3', '4-1-4-1', '4-3-2-1'], poor: ['4-4-2', '5-4-1', '5-3-2'] } },
  verticalPossession: { name: 'Vertical Possession', mindset: 'attacking', school: 'possession', tempo: 0.03, aggression: 1,
    needs: [[['creator', 'builder'], 3], [['runner', 'wide'], 3], [['finisher'], 1]],
    formations: { good: ['4-2-3-1', '4-3-1-2', '4-3-2-1'], poor: ['5-4-1', '4-5-1', '3-5-2'] } },
  wingPlay: { name: 'Wing Play', mindset: 'attacking', school: 'wings', tempo: 0.02, aggression: 1,
    needs: [[['wide'], 4], [['target', 'finisher'], 2], [['runner'], 3]],
    formations: { good: ['4-3-3', '3-4-3', '4-2-4'], poor: ['4-3-1-2', '4-2-2-2', '4-3-2-1'] } },
  // ── ultra attacking ──
  highLine: { name: 'High Line', mindset: 'ultraAttacking', school: 'press', tempo: 0.04, aggression: 1.1,
    needs: [[['stopper', 'winner'], 4], [['runner'], 3], [['builder'], 1]],
    formations: { good: ['4-3-3', '4-2-3-1', '3-4-3'], poor: ['5-4-1', '5-3-2', '4-5-1'] } },
  gegenpress: { name: 'Gegenpress', mindset: 'ultraAttacking', school: 'press', tempo: 0.05, aggression: 1.2,
    needs: [[['runner', 'winner'], 7]],
    formations: { good: ['4-2-2-2', '4-3-3', '4-2-3-1'], poor: ['5-3-2', '5-4-1', '4-5-1'] } },
  allOutAttack: { name: 'All-Out Attack', mindset: 'ultraAttacking', school: 'press', tempo: 0.07, aggression: 1.15,
    needs: [[['finisher', 'creator', 'wide', 'target'], 6], [['runner'], 2]],
    formations: { good: ['4-2-4', '3-3-1-3', '3-4-3'], poor: ['5-4-1', '5-3-2', '4-5-1'] } },
};
// A wider menu should not raise scoring simply because more of its options play quickly.
const addedProfiles=Object.entries(ADDITIONAL_PLAYSTYLES);
const tempoOffset=addedProfiles.reduce((sum,[,profile])=>{
  const reference=Object.values(originalPlaystyles).find(style=>style.mindset===enginePlaystyleId(profile.mindset));
  return sum+profile.tempo-reference.tempo;
},0)/addedProfiles.length;

export const PLAYSTYLES = {
  ...originalPlaystyles,
  ...Object.fromEntries(addedProfiles.map(([id,profile])=>[enginePlaystyleId(id),{
    ...profile,mindset:enginePlaystyleId(profile.mindset),tempo:profile.tempo-tempoOffset,
  }])),
};
const legacyPlaystyles=Object.keys(originalPlaystyles);
export const PLAYSTYLE_LIST = Object.keys(PLAYSTYLES);
export const MINDSET_LIST = Object.keys(MINDSETS);
/** What the playstyle dropdown shows for a mindset. */
export const playstylesFor = mindset => PLAYSTYLE_LIST.filter(id => PLAYSTYLES[id].mindset === (MINDSET_ALIAS[mindset] ?? mindset));
/** The playstyle that is pre-selected when a mindset is picked (first entry of its dropdown). */
export const DEFAULT_PLAYSTYLE = Object.fromEntries(MINDSET_LIST.map(m => [m, playstylesFor(m)[0]]));

const mindsetOf = t => MINDSET_ALIAS[t.mindset] ?? t.mindset ?? 'balanced';
const playstyleOf = t => t.playstyle ?? DEFAULT_PLAYSTYLE[mindsetOf(t)];
/** Fill in defaults (and the old 'allOut' name) so every function can rely on mindset + playstyle. */
export const normalizeTeam = t => ({ ...t, mindset: mindsetOf(t), playstyle: playstyleOf(t) });

// 'a>b' : playstyle a has an edge over playstyle b (1 = clear, 0.5 = slight). Only ONE direction per pair.
// Football logic: pressing beats short build-up; direct play and counters beat pressing and high lines;
// possession keeps the ball from direct teams; low blocks frustrate possession and kill counters (no space);
// width stretches blocks; high lines squeeze passive teams. Check balance with: node calibrate.mjs balance
const EDGES = [
  ['gegenpress','tikiTaka',1], ['gegenpress','wideBuildUp',0.5],
  ['highLine','tikiTaka',0.5], ['highLine','ultraLowBlock',0.5], ['highLine','lowBlock',0.5],
  ['highLine','wideBuildUp',0.5], ['highLine','wingPlay',0.5],
  ['longBallCounter','gegenpress',1], ['longBallCounter','highLine',1], ['longBallCounter','allOutAttack',0.5],
  ['shortBallCounter','highLine',0.5], ['shortBallCounter','allOutAttack',1], ['shortBallCounter','gegenpress',0.5],
  ['shortBallCounter','wingPlay',0.5],
  ['tikiTaka','longBallCounter',1], ['tikiTaka','adaptiveMidBlock',0.5], ['tikiTaka','wingPlay',0.5],
  ['tikiTaka','verticalPossession',0.5],
  ['ultraLowBlock','tikiTaka',0.5], ['ultraLowBlock','shortBallCounter',1], ['ultraLowBlock','verticalPossession',0.5],
  ['lowBlock','tikiTaka',0.5], ['lowBlock','shortBallCounter',1], ['lowBlock','longBallCounter',0.5],
  ['catenaccio','wingPlay',0.5], ['catenaccio','wideBuildUp',0.5], ['catenaccio','highLine',0.5],
  ['wingPlay','lowBlock',1], ['wingPlay','ultraLowBlock',0.5], ['wingPlay','adaptiveMidBlock',0.5],
  ['verticalPossession','adaptiveMidBlock',0.5], ['verticalPossession','highLine',0.5], ['verticalPossession','catenaccio',0.5],
  ['adaptiveMidBlock','allOutAttack',0.5], ['adaptiveMidBlock','wideBuildUp',0.5], ['adaptiveMidBlock','longBallCounter',0.5],
  ['wideBuildUp','longBallCounter',0.5], ['wideBuildUp','lowBlock',0.5], ['wideBuildUp','verticalPossession',0.5],
  ['allOutAttack','ultraLowBlock',0.5], ['allOutAttack','lowBlock',0.5], ['allOutAttack','catenaccio',0.5],
];
export const MATCHUPS = {};
for (const [a, b, s] of EDGES) {
  if (!PLAYSTYLES[a] || !PLAYSTYLES[b]) throw new Error(`bad playstyle edge ${a}>${b}`);
  if (MATCHUPS[`${b}>${a}`]) throw new Error(`edge listed both ways: ${a}/${b}`);
  MATCHUPS[`${a}>${b}`] = s;
}
/** How much playstyle a beats playstyle b: +1 clear, +0.5 slight, 0 none, negative = b beats a. */
const originalTraits = {
  ultraLowBlock:{block:1,line:-1,direct:.36}, catenaccio:{block:.87,line:-.71,marking:.57,transition:.6},
  lowBlock:{block:.86,line:-.65,transition:.45}, longBallCounter:{direct:.91,transition:.89,line:-.45},
  adaptiveMidBlock:{block:.58,press:.55,transition:.46,short:.48}, shortBallCounter:{short:.68,transition:.84,press:.5},
  wideBuildUp:{width:.86,short:.58,direct:.34}, tikiTaka:{short:.98,rotation:.65,press:.62,line:.51},
  verticalPossession:{short:.69,direct:.46,transition:.53,line:.38}, wingPlay:{width:1,direct:.48,aerial:.56,line:.4},
  highLine:{press:.79,line:.87,short:.53}, gegenpress:{press:1,line:.75,transition:.77,short:.4},
  allOutAttack:{press:.91,line:.94,width:.67,direct:.65,transition:.43},
};

function tacticalEdge(a, b) {
  const pressure = (a.press ?? 0) * (b.short ?? 0) * (1 - .6 * (b.direct ?? 0));
  const overThePress = (a.direct ?? 0) * (b.press ?? 0);
  const behindTheLine = (a.transition ?? 0) * Math.max(0, b.line ?? 0);
  const stretchTheBlock = (a.width ?? 0) * (b.block ?? 0);
  const denyTheCounter = (a.block ?? 0) * (b.transition ?? 0);
  const escapeMarkers = (a.rotation ?? 0) * (b.marking ?? 0);
  const retainTheBall = (a.short ?? 0) * (b.direct ?? 0);
  return .75 * pressure + .64 * overThePress + .68 * behindTheLine + .54 * stretchTheBlock +
    .48 * denyTheCounter + .66 * escapeMarkers + .34 * retainTheBall;
}

const traitsOf = id => PLAYSTYLES[id]?.traits ?? originalTraits[id] ?? {};

export const styleEdge = (a, b) => {
  if (a === b) return 0;
  if (!PLAYSTYLES[a]?.traits && !PLAYSTYLES[b]?.traits) return (MATCHUPS[`${a}>${b}`] || 0) - (MATCHUPS[`${b}>${a}`] || 0);
  return clamp(tacticalEdge(traitsOf(a), traitsOf(b)) - tacticalEdge(traitsOf(b), traitsOf(a)), -1, 1);
};

// Compare the players responsible for each phase. A tactic's paper advantage
// counts for less when the opponent has the players to deal with it.
function tacticalExecutionEdge(a, b, own, opponent) {
  function contest(style, rival, attack, defence) {
    const pressure = (style.press ?? 0) * (rival.short ?? 0) * (attack.press - defence.retention);
    const possession = (style.short ?? 0) * (.45 + .55 * (rival.press ?? 0)) * (attack.retention - defence.press);
    const direct = (style.direct ?? 0) * (.45 + .55 * (rival.press ?? 0)) * (attack.direct - defence.recover);
    const counter = (style.transition ?? 0) * (.45 + .55 * Math.max(0, rival.line ?? 0)) * (attack.counter - defence.recover);
    const width = (style.width ?? 0) * (.55 + .45 * (rival.block ?? 0)) * (attack.width - defence.flank);
    const rotation = (style.rotation ?? 0) * (.40 + .60 * (rival.marking ?? 0)) * (attack.rotation - defence.screen);
    return .23 * pressure + .18 * possession + .17 * direct + .23 * counter + .24 * width + .13 * rotation;
  }
  const first = traitsOf(a), second = traitsOf(b);
  return clamp(contest(first, second, own, opponent) - contest(second, first, opponent, own), -1, 1);
}

export const ROLE_BY_POS = { GK:'keeper', CB:'stopper', RB:'runner', LB:'runner', RWB:'runner', LWB:'runner',
  CDM:'winner', CM:'runner', CAM:'creator', RM:'wide', LM:'wide', RW:'wide', LW:'wide', CF:'creator', ST:'finisher' };
const rolesOf = c => (c.roles && c.roles.length ? c.roles : [ROLE_BY_POS[c.pos[0]]]);

// complementary (+) or overlapping (-) role pairs
const ROLE_LINKS = {
  'creator|finisher': 0.20, 'creator|winner': 0.20, 'builder|stopper': 0.20, 'target|wide': 0.20,
  'creator|runner': 0.15, 'keeper|stopper': 0.10, 'builder|keeper': 0.10, 'creator|target': 0.10,
  'finisher|wide': 0.10, 'builder|winner': 0.10, 'builder|runner': 0.10, 'creator|wide': 0.05,
  'creator|creator': -0.05, 'stopper|stopper': -0.05, 'finisher|finisher': -0.08,
  'winner|winner': -0.10, 'target|target': -0.15,
};

/* ───────────── data helpers ───────────── */

/** Key for CONFIG.chem.partnerships. Order of the two pids does not matter. */
export const partnershipKey = (pidA, pidB) => [pidA, pidB].sort().join('|');

/**
 * Turn the squads you already store into card histories.
 * squads: [{ team:'barcelona', year:2010, pids:[...] }, { team:'ESP', year:2010, nat:true, pids:[...] }]
 * returns Map pid -> [{ team, year, nat? }]  (assign to card.history)
 */
export function buildHistories(squads) {
  const out = new Map();
  for (const sq of squads) for (const pid of sq.pids) {
    if (!out.has(pid)) out.set(pid, []);
    const list = out.get(pid);
    if (list.some(h => h.team === sq.team && h.year === sq.year)) continue;
    list.push(sq.nat ? { team: sq.team, year: sq.year, nat: true } : { team: sq.team, year: sq.year });
  }
  return out;
}

/* ───────────── chemistry ───────────── */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const iqOf = c => c.iq ?? clamp((c.ovr - 80) / 14, 0, 1);

const seasonIndex = new WeakMap();   // history array -> Map('team|year' -> { year, nat })
function indexOf(history) {
  let m = seasonIndex.get(history);
  if (!m) {
    m = new Map();
    for (const h of history) {
      const k = `${h.team}|${h.year}`;
      const old = m.get(k);
      m.set(k, { year: h.year, nat: !!(h.nat || old?.nat), domestic: h.domestic ?? old?.domestic, cup: h.cup ?? old?.cup });
    }
    seasonIndex.set(history, m);
  }
  return m;
}

/** Weighted number of seasons two cards' people have shared, from ANY competition. */
export function sharedSeasons(a, b, cfg = CONFIG) {
  const c = cfg.chem;
  const ia = indexOf(a.history || []), ib = indexOf(b.history || []);
  let total = 0;
  for (const [key, hb] of ib) {
    const ha = ia.get(key);
    if (!ha) continue;
    const ya = a.year ?? hb.year, yb = b.year ?? hb.year;      // a card without a year counts as "that season"
    const gap = (Math.abs(hb.year - ya) + Math.abs(hb.year - yb)) / 2;
    const memory = c.memoryFloor + (1 - c.memoryFloor) * Math.exp(-gap / c.memoryYears);
    const future = hb.year > Math.max(ya, yb) ? c.futureDiscount : 1;
    const shared = c.sharedSeasonWeight?.(a, b, ha, hb) ?? 1;
    total += (ha.nat || hb.nat ? c.nationWeight : 1) * memory * future * shared;
  }
  return total;
}

/** Chemistry between two cards, 0..1, with the parts so you can show "why" in the UI. */
export function pairChemistry(a, b, { matchesTogether = 0, cfg = CONFIG } = {}) {
  const c = cfg.chem;
  const seasons = sharedSeasons(a, b, cfg) + matchesTogether / c.matchesPerSeason;
  const familiarity = 1 - Math.exp(-seasons / c.saturation);
  const roles = ROLE_LINKS[[rolesOf(a)[0], rolesOf(b)[0]].sort().join('|')] || 0;
  const school = a.school && a.school === b.school ? c.sameSchool : 0;
  const reading = c.eliteReading * Math.min(iqOf(a), iqOf(b));
  const fit = clamp(c.baseFit + roles + school + reading, 0.05, 0.75);
  const culture = a.nation && a.nation === b.nation ? c.sameNation
    : a.lang && a.lang === b.lang ? c.sameLanguage : 0;
  const bonus = c.partnerships[partnershipKey(a.pid, b.pid)] || 0;
  // "noisy OR": any one strong reason is enough, and reasons never stack past 100%
  const value = clamp(1 - (1 - fit) * (1 - 0.9 * familiarity) * (1 - culture) + bonus, 0, 1);
  return { value, familiarity, fit, culture, bonus, seasons };
}

/** Raw team chemistry for one formation (before the formation-neutral correction). */
function rawChemistry(team, cfg) {
  const slots = formationsOf(cfg)[team.formation];
  const sums = { all: [0, 0], attack: [0, 0], midfield: [0, 0], defence: [0, 0] };
  const links = [];
  let plain = 0, n = 0;
  for (let i = 0; i < 11; i++) for (let j = i + 1; j < 11; j++) {
    const a = team.players[i], b = team.players[j], si = slots[i], sj = slots[j];
    if (!a || !b) continue;
    const usable = p => clamp(1 + p / 20, 0.5, 1);   // out of position weakens the link
    const value = pairChemistry(a, b, { matchesTogether: team.matchesTogether, cfg }).value
      * Math.min(usable(positionPenalty(a, si.pos)), usable(positionPenalty(b, sj.pos)));
    const d = Math.hypot(si.x - sj.x, si.y - sj.y);
    const spine = Math.abs(si.x - 50) < 20 && Math.abs(sj.x - 50) < 20 ? 1.25 : 1;
    const w = Math.exp(-((d / 28) ** 2)) * spine;
    const li = si.pos === 'GK' ? [0, 0, 1] : LINE[si.pos];
    const lj = sj.pos === 'GK' ? [0, 0, 1] : LINE[sj.pos];
    ['attack', 'midfield', 'defence'].forEach((k, idx) => {
      const wk = w * (li[idx] + lj[idx]) / 2;
      sums[k][0] += wk * value; sums[k][1] += wk;
    });
    sums.all[0] += w * value; sums.all[1] += w;
    plain += value; n++;
    if (w > 0.2) links.push({ from: i, to: j, value, importance: w });
  }
  const dressingRoom = n ? plain / n : 0;
  const score = k => 100 * (0.85 * (sums[k][1] ? sums[k][0] / sums[k][1] : dressingRoom) + 0.15 * dressingRoom);
  return { score: score('all'), attack: score('attack'), midfield: score('midfield'), defence: score('defence'), links };
}

/**
 * A formation may not hand out free strength through chemistry. Some shapes (two CAMs behind a striker) simply contain
 * more complementary role pairs than others, so their raw score is higher for the same kind of squad. We measure that
 * structural bump with a reference XI (default roles, about 1.5 seasons of familiarity, no nations) and subtract it, relative to 4-3-3.
 * Real differences (shared seasons, nations, roles that actually clash or click) are untouched.
 */
const refScores = new WeakMap(); // Keep reference scores separate for each set of formation slots.
function refChemistry(formation, cfg) {
  const slots = formationsOf(cfg)[formation], c = cfg.chem;
  let scores = refScores.get(slots);
  if (!scores) { scores = new Map(); refScores.set(slots, scores); }
  const key = [c.baseFit, c.eliteReading, c.saturation, c.matchesPerSeason].join();
  let score = scores.get(key);
  if (!score) {
    score = rawChemistry({ formation, matchesTogether: 60, players: slots.map((sl, i) =>
      ({ pid: `ref${i}`, ovr: 85, pos: [sl.pos], year: 2012, history: [] })) }, cfg);
    scores.set(key, score);
  }
  return score;
}
function chemOffset(formation, cfg) {
  const a = refChemistry(formation, cfg), b = refChemistry('4-3-3', cfg);
  return { score: a.score - b.score, attack: a.attack - b.attack, midfield: a.midfield - b.midfield, defence: a.defence - b.defence };
}

/** Team chemistry 0..100, overall and per line, plus every link (for drawing green/red lines). Formation-neutral. */
export function teamChemistry(team, { cfg = CONFIG } = {}) {
  const raw = rawChemistry(team, cfg), off = chemOffset(team.formation, cfg);
  return { score: raw.score - off.score, attack: raw.attack - off.attack, midfield: raw.midfield - off.midfield,
    defence: raw.defence - off.defence, links: raw.links };
}

const lineupScores = new WeakMap();
export function lineupChemistryBreakdown(players, competitionId) {
  let scores = lineupScores.get(players);
  if (!scores) lineupScores.set(players,scores = new Map());
  if (!scores.has(competitionId)) {
    const picked = new Map();
    const squads = new Map();
    for (const player of players) {
      if (!player || picked.has(player.pid)) continue;
      picked.set(player.pid,{playerId:player.pid,nationality:player.chemistryNation});
      for (const squad of player.squadHistory ?? []) {
        if (!squads.has(squad)) squads.set(squad,[]);
        squads.get(squad).push({playerId:player.pid});
      }
    }
    const seasons = Array.from(squads,([squad,members]) => ({...squad,members}));
    scores.set(competitionId,calculateChemistry([...picked.values()],seasons,{competitionId,lineupSize:11}));
  }
  return scores.get(competitionId);
}

export function lineupChemistry(players, competitionId) {
  return lineupChemistryBreakdown(players,competitionId).score;
}

/** Map the engine's familiarity scale onto a meter where 50 has zero rating effect. */
export function chemistryMeter(score, neutral) {
  const strong = neutral + 23;
  const exceptional = Math.max(85, strong + 10);
  if (score < neutral) return clamp(Math.round(50 * score / neutral), 0, 49);
  if (score < strong) return Math.round(50 + 40 * (score - neutral) / (strong - neutral));
  if (score >= exceptional) return 100;
  return Math.min(99, Math.round(90 + 10 * (score - strong) / (exceptional - strong)));
}


/**
 * Where does "neutral" sit for YOUR card pool? Feed it a few hundred random drafts
 * (teams in the same shape as above) and set CONFIG.chem.neutral = result.median.
 */
export function chemistryBaseline(teams, { cfg = CONFIG } = {}) {
  const v = teams.map(t => teamChemistry(t, { cfg }).score).sort((x, y) => x - y);
  const at = q => v[Math.min(v.length - 1, Math.floor(q * v.length))];
  return { median: at(0.5), p10: at(0.1), p90: at(0.9), min: v[0], max: v[v.length - 1] };
}

/* ───────────── team ratings ───────────── */

/** Raw share (0..1) of the playstyle's role needs that the XI meets. A player with several roles fills only ONE need. */
function rawStyleFit(team, id = playstyleOf(team)) {
  const ps = PLAYSTYLES[id];
  const outfield = team.players.slice(1);
  const roles = outfield.map(rolesOf);
  const slots = ps.needs.flatMap(([wanted, need]) => Array(need).fill(wanted));
  const filledBy = Array(slots.length).fill(-1);
  const place = (i, seen) => slots.some((wanted, k) => {          // augmenting-path matching: best possible assignment
    if (seen.has(k) || !roles[i].some(r => wanted.includes(r))) return false;
    seen.add(k);
    if (filledBy[k] >= 0 && !place(filledBy[k], seen)) return false;
    filledBy[k] = i;
    return true;
  });
  let have = 0;
  for (let i = 0; i < outfield.length; i++) if (place(i, new Set())) have++;
  const schooled = outfield.filter(p => p.school === ps.school).length;
  return clamp(have / slots.length + 0.03 * schooled, 0, 1);
}

/** Explicit preferred/poor shapes lead, with a smaller structural score for other shapes. */
const newShapeFit = {
  '1-3-3-3': [['catenaccio', 'lowBlock'], ['gegenpress', 'highLine']],
  '2-3-2-3': [['tikiTaka', 'verticalPossession'], ['ultraLowBlock', 'lowBlock']],
  '2-3-5': [['wingPlay', 'allOutAttack'], ['ultraLowBlock', 'lowBlock']],
  '3-2-1-4': [['wingPlay', 'allOutAttack'], ['catenaccio', 'ultraLowBlock']],
  '3-2-2-3': [['tikiTaka', 'shortBallCounter'], ['ultraLowBlock']],
  '3-2-4-1': [['tikiTaka', 'verticalPossession', 'gegenpress'], ['ultraLowBlock']],
  '3-2-5': [['wingPlay', 'tikiTaka', 'allOutAttack'], ['ultraLowBlock']],
  '3-4-1-2': [['wideBuildUp', 'longBallCounter'], ['tikiTaka']],
  '3-5-1-1': [['adaptiveMidBlock', 'catenaccio'], ['allOutAttack']],
  '4-1-2-1-2': [['verticalPossession', 'tikiTaka'], ['wingPlay', 'wideBuildUp']],
  '4-1-3-2': [['longBallCounter', 'shortBallCounter'], ['allOutAttack']],
  '4-4-1-1': [['adaptiveMidBlock', 'lowBlock'], ['allOutAttack']],
  '4-6-0': [['tikiTaka', 'verticalPossession'], ['longBallCounter', 'allOutAttack']],
  '5-2-3': [['longBallCounter', 'wingPlay'], ['tikiTaka']],
};

export function shapeMatch(formation, id, cfg=CONFIG) {
  const f = PLAYSTYLES[id].formations;
  if (f.good.includes(formation)) return 1;
  if (f.poor.includes(formation)) return -1;
  const added = cfg.legacyTactics ? undefined : newShapeFit[formation];
  if (added?.[0].includes(id)) return 1;
  if (added?.[1].includes(id)) return -1;
  return cfg.ratings.contextualTactics ? .65 * formationSuitability(formationsOf(cfg)[formation], id) : 0;
}

function attributeProfile(team, cfg) {
  if (!cfg.ratings.attributeFitRange) return;
  const slots = formationsOf(cfg)[team.formation];
  const suitability = cfg.ratings.contextualTactics
    ? team.players.map((player, i) => clamp(1 + positionPenalty(player, slots[i].pos) / 16, .2, 1)) : undefined;
  return squadAttributeFit(team.players, slots, suitability);
}

/**
 * How well the XI suits its playstyle, 0..1:
 *   squad = do the players' roles match what the playstyle needs? A typical squad scores 0.5 (no bonus, no penalty).
 *           Hard-to-build playstyles (tiki-taka) can reach 1; easy ones (adaptive mid block) top out near 0.6,
 *           so the reward matches how hard the squad was to draft.
 *   shape = does the formation suit the playstyle? (+/- CONFIG.ratings.shapeFit)
 *   attributes = are the players in the relevant slots strong at the skills the tactic needs?
 */
export function styleFitParts(team, cfg = CONFIG, rawFit, attributeScore) {
  const id = playstyleOf(team);
  const raw = rawFit ?? rawStyleFit(team, id);
  const base = clamp(cfg.ratings.styleBase?.[id] ?? 0.5, 0.05, 0.95);
  const span = Math.max(raw >= base ? 1 - base : base, cfg.ratings.fitMinSpan);
  const squad = clamp(0.5 + 0.5 * (raw - base) / span, 0, 1);
  const shape = shapeMatch(team.formation, id, cfg) * cfg.ratings.shapeFit;
  const attributes = cfg.ratings.attributeFitRange
    ? cfg.ratings.attributeFitRange * (attributeScore ?? attributeProfile(team, cfg).fit(id)) : 0;
  return { squad, shape, attributes, total: clamp(squad + shape + attributes, 0, 1) };
}
export const styleFit = (team, cfg = CONFIG) => styleFitParts(team, cfg).total;

/** Average raw role-match per playstyle over a sample of teams (use drafts over ALL formations). Paste into CONFIG.ratings.styleBase. */
export function styleBaselines(teams) {
  const out = {};
  for (const id of PLAYSTYLE_LIST)
    out[id] = +(teams.reduce((s, t) => s + rawStyleFit(t, id), 0) / teams.length).toFixed(2);
  return out;
}

/**
 * Calibrate chemistry "neutral" and the playstyle baselines to YOUR card pool. Feed it ~500 random drafts
 * (spread over all formations). With apply:true it writes the result into cfg.
 */
export function calibrateToPool(teams, { cfg = CONFIG, apply = false } = {}) {
  const chem = chemistryBaseline(teams, { cfg });
  const styleBase = styleBaselines(teams);
  if (apply) { cfg.chem.neutral = +chem.median.toFixed(1); Object.assign(cfg.ratings.styleBase, styleBase); }
  return { chemNeutral: +chem.median.toFixed(1), styleBase, chem };
}

export function validateTeam(team, { cfg = CONFIG } = {}) {
  const name = team?.name ?? 'team';
  if (!team || !Object.hasOwn(formationsOf(cfg), team.formation)) throw new Error(`${name}: unknown formation ${team?.formation}`);
  if (!Array.isArray(team.players) || team.players.length !== 11) throw new Error(`${name}: need 11 players`);
  for (const p of team.players) {
    if (!p || p.pid == null || !Number.isFinite(p.ovr) || !Array.isArray(p.pos) || !p.pos.length)
      throw new Error(`${name}: bad card ${p?.name ?? p?.id ?? p} (needs pid, ovr, pos[])`);
    const badPos = p.pos.find(x => !Object.hasOwn(LINE, x));
    if (badPos !== undefined) throw new Error(`${name}: ${p.name ?? p.pid} has unknown position "${badPos}" (use ${Object.keys(LINE).join(' ')})`);
    const badRole = p.roles?.find(x => !Object.hasOwn(SCORER, x));
    if (badRole !== undefined) throw new Error(`${name}: ${p.name ?? p.pid} has unknown role "${badRole}" (use ${Object.keys(SCORER).join(' ')})`);
  }
  if (new Set(team.players.map(p => p.pid)).size !== 11) throw new Error(`${name}: same person drafted twice`);
  const mindset = mindsetOf(team);
  if (!Object.hasOwn(MINDSETS, mindset)) throw new Error(`${name}: unknown mindset ${team.mindset}`);
  const style = playstyleOf(team);
  if (!Object.hasOwn(PLAYSTYLES, style)) throw new Error(`${name}: unknown playstyle ${style}`);
  if (PLAYSTYLES[style].mindset !== mindset)
    throw new Error(`${name}: ${style} belongs to the ${PLAYSTYLES[style].mindset} mindset, not ${mindset}`);
}

/** Shared rating components the advisor can reuse across playstyles. */
function baseParts(team, competition, cfg) {
  const comp = COMPETITIONS[competition];
  if (!comp) throw new Error(`Unknown competition ${competition}`);
  const slots = formationsOf(cfg)[team.formation];
  const eff = team.players.map((p, i) => p.ovr + positionPenalty(p, slots[i].pos));
  const bodies = presenceEdge(team.formation, cfg);
  const chem = teamChemistry(team, { cfg });
  const historicalChemistry = team.chemistryCompetition && !cfg.useLegacyChemistry
    ? lineupChemistry(team.players,team.chemistryCompetition) : undefined;
  // Express the historical score in the match model's rating units. Keep the
  // old line balance and the extra cohesion earned from playing together.
  const beforeCampaign = historicalChemistry !== undefined && team.matchesTogether
    ? teamChemistry({...team,matchesTogether:0},{cfg}).score : chem.score;
  const chemBonus = score => {
    const delta = historicalChemistry === undefined ? score - cfg.chem.neutral
      : chemistryRatingOffset(historicalChemistry) + (score - beforeCampaign);
    return clamp(delta * cfg.chem.pointsPerChem,-cfg.chem.cap,cfg.chem.cap) * comp.chemWeight;
  };
  const quality = idx => {
    let s = 0, w = 0;
    slots.forEach((sl, i) => { s += LINE[sl.pos][idx] * eff[i]; w += LINE[sl.pos][idx]; });
    return s / w;
  };
  const ks = cfg.ratings.keeperShare;
  return {
    attack:   { quality: quality(0), presence: bodies[0], chemistry: chemBonus(chem.attack) },
    midfield: { quality: quality(1), presence: bodies[1], chemistry: chemBonus(chem.midfield) },
    defence:  { quality: quality(2) * (1 - ks) + eff[0] * ks, presence: bodies[2] * (1 - ks),
                chemistry: chemBonus(chem.defence) * (1 - ks) },
    keeper: eff[0], chem, historicalChemistry, ks,
  };
}
const lineTotal = ({ quality, presence, chemistry }, fit) => quality + presence + chemistry + fit;

function withFit(base, fit, cfg) {
  const bonus = (fit - 0.5) * cfg.ratings.styleFitRange;
  const mk = (line, share = 1) => {
    const contribution = bonus * share;
    return { ...line, fit: contribution, total: lineTotal(line, contribution) };
  };
  return { attack: mk(base.attack), midfield: mk(base.midfield), defence: mk(base.defence, 1 - base.ks) };
}

/**
 * The full rating breakdown, line by line:  quality (player ovr after position penalties),
 * presence (formation bodies), chemistry, fit (squad + formation suit the playstyle). total = sum of the four.
 * Use this to show the player WHY the team is rated what it is.
 */
export function explainRatings(team, competition = 'ucl', { cfg = CONFIG } = {}) {
  validateTeam(team, { cfg });
  const base = baseParts(team, competition, cfg);
  const profile = attributeProfile(team, cfg);
  const fit = styleFitParts(team, cfg, undefined, profile?.fit(playstyleOf(team)));
  const lines = withFit(base, fit.total, cfg);
  const execution = cfg.ratings.contextualTactics ? profile?.execution() : undefined;
  return { ...lines, keeper: base.keeper, chem: base.chem, historicalChemistry: base.historicalChemistry, styleFit: fit.total, fit,
    ...(execution && { execution }) };
}

/**
 * One number for "how strong is this team", weighted the way the match model weighs the three lines
 * (attack and defence count the same, midfield a little less). Use this to compare or sort teams.
 */
export function strength(r, cfg = CONFIG) {
  const { kAttackDefence: ka, kMidfield: km } = cfg.match;
  return (ka * (r.attack + r.defence) + 2 * km * r.midfield) / (2 * ka + 2 * km);
}

export function teamRatings(team, competition = 'ucl', { cfg = CONFIG } = {}) {
  const x = explainRatings(team, competition, { cfg });
  const historical=team.historicalStrength;
  const r = { attack: x.attack.total, midfield: x.midfield.total, defence: x.defence.total, keeper: x.keeper };
  if(historical) {
    // Historical results set the club baseline. Recorded starters can still change its strength and chemistry.
    const baseline={attack:80+Math.log(historical.attack)/.045,midfield:80,
      defence:80-Math.log(historical.defence)/.045,keeper:80};
    const rosterWeight=historical.rosterWeight??0;
    for(const line of Object.keys(r)) r[line]=baseline[line]*(1-rosterWeight)+r[line]*rosterWeight;
  }
  return { ...r, overall: strength(r, cfg), chemistry: x.chem.score, historicalChemistry: x.historicalChemistry,
    styleFit: x.styleFit, fit: x.fit, links: x.chem.links,
    parts: { attack: x.attack, midfield: x.midfield, defence: x.defence }, ...(x.execution && { execution:x.execution }) };
}

/* ───────────── randomness (seeded: same seed, same match) ───────────── */

export function makeRng(seed = Math.random()) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = rng => Math.sqrt(-2 * Math.log(rng() || 1e-12)) * Math.cos(2 * Math.PI * rng());
const pick = (items, weight, rng) => {
  const w = items.map(weight);
  let r = rng() * w.reduce((s, x) => s + x, 0);
  for (let i = 0; i < items.length; i++) if ((r -= w[i]) <= 0) return items[i];
  return items[items.length - 1];
};

/* ───────────── the match ───────────── */

const midfieldControl = (midfield, opponent) => clamp((midfield - opponent - 3) / 8, 0, 1);

/** Expected goals over 90 minutes for side `a` against side `b`. a, b = { team, ratings:{attack,midfield,defence} } */
export function expectedGoals(a, b, { competition = 'ucl', venue = 'neutral', cfg = CONFIG } = {}) {
  const m = cfg.match, comp = COMPETITIONS[competition];
  const { ratings: ra, team: ta } = a, { ratings: rb, team: tb } = b;
  const ground = venue === 'home' ? cfg.competition?.home ?? comp.home :
    venue === 'away' ? cfg.competition?.away ?? comp.away : 1;
  const pa = playstyleOf(ta), pb = playstyleOf(tb);
  const edge = styleEdge(pa, pb);
  const execution = cfg.ratings.contextualTactics && ra.execution && rb.execution
    ? Math.min(.06, m.styleEdge * .4) * tacticalExecutionEdge(pa, pb, ra.execution, rb.execution) : 0;
  const attackingPlan = cfg.playstyleCalibration?.[pa], defendingPlan = cfg.playstyleCalibration?.[pb];
  // A coordinated press can prevent counters at source. Direct opponents can still play through or over it.
  const pressingExposure = defendingPlan?.pressingExposure
    ? defendingPlan.pressingExposure * clamp((rb.midfield - ra.midfield) / 15, 0, 1)
    : 0;
  const protection = defendingPlan?.counterpressProtection
    ? Math.min(defendingPlan.maxProtection ?? 0.25,
      defendingPlan.counterpressProtection * clamp(rb.styleFit ?? 0.5, 0, 1))
      * (1 - 0.75 * Math.max(0, edge)) * (1 - pressingExposure)
    : 0;
  const awayRate = venue === 'away' && attackingPlan?.awayAttackRate !== undefined
    ? 1 + (attackingPlan.awayAttackRate - 1) * midfieldControl(ra.midfield, rb.midfield) : 1;
  // Sustained pressure against a set defence has fewer quick turnovers to attack.
  const pressureRate = attackingPlan?.attackRateWhenDominant === undefined ? 1 :
    1 + (attackingPlan.attackRateWhenDominant - 1) * midfieldControl(ra.midfield, rb.midfield);
  const aerialThreat = (PLAYSTYLES[pa].traits?.deadBall ?? 0) * (0.025 + .025 * (PLAYSTYLES[pb].traits?.block ?? originalTraits[pb]?.block ?? 0));
  const xg = (cfg.competition?.goals ?? comp.goals)
    * Math.exp(m.kAttackDefence * (ra.attack - rb.defence) + m.kMidfield * (ra.midfield - rb.midfield))
    * (1 + m.styleEdge * edge + execution)
    * MINDSETS[mindsetOf(ta)][0]
    * MINDSETS[mindsetOf(tb)][1]
    * (1 + (attackingPlan?.tempo ?? PLAYSTYLES[pa].tempo)) * (1 + (defendingPlan?.tempo ?? PLAYSTYLES[pb].tempo))
    * (attackingPlan?.attackRate ?? 1) * awayRate * pressureRate
    * (1 - protection)
    * (1 + aerialThreat)
    * ground;
  return clamp(xg, 0.15, 5);
}

/** Win / draw / loss probabilities of 90 minutes from two expected-goals numbers (Poisson, no form noise). */
export function poissonOutcome(xgA, xgB, max = 10, legacy = false) {
  let w = 0, d = 0, l = 0;
  if (legacy) {
    const pmf = lam => { const p = [Math.exp(-lam)]; for (let k = 1; k <= max; k++) p.push(p[k - 1] * lam / k); return p; };
    const pa = pmf(xgA), pb = pmf(xgB);
    for (let i = 0; i <= max; i++) for (let j = 0; j <= max; j++) {
      const p = pa[i] * pb[j];
      if (i > j) w += p; else if (i === j) d += p; else l += p;
    }
  } else {
    let earlierA = 0, earlierB = 0;
    let pa = Math.exp(-xgA), pb = Math.exp(-xgB);
    for (let i = 0; i <= max; i++) {
      w += pa * earlierB;
      l += pb * earlierA;
      d += pa * pb;
      earlierA += pa;
      earlierB += pb;
      pa = pa * xgA / (i + 1);
      pb = pb * xgB / (i + 1);
    }
  }
  const t = w + d + l;
  return { w: w / t, d: d / t, l: l / t };
}

const SCORER = { finisher: 1.6, target: 1.4, wide: 1.1, creator: 0.9, runner: 0.7, winner: 0.4, builder: 0.35, stopper: 0.35, keeper: 0 };
const ASSIST = { creator: 1.8, wide: 1.4, runner: 1.0, builder: 0.8, target: 0.7, finisher: 0.6, winner: 0.5, stopper: 0.2, keeper: 0.05 };
const possessionBias = ({ traits,school }) => traits ? .058*(traits.short??0)-.035*(traits.direct??0) : school==='possession'?.05:0;

/**
 * Interactive match.  const m = createMatch(home, away, opts);
 * m.playTo(45); m.setTactics('home', { mindset: 'attacking' }); m.playTo(90); m.result();
 * opts: { competition, neutral, seed, rng, cfg, ratings:{home,away}, recordLiveStats }
 */
export function createMatch(home, away, opts = {}) {
  const { competition = 'ucl', seed, cfg = CONFIG, ratings, lead = 0 } = opts;
  const neutral = COMPETITIONS[competition]?.neutral || opts.neutral === true;
  const m = cfg.match;
  const rng = opts.rng || makeRng(seed);
  const form = () => (rng() < m.wildChance ? (rng() < 0.5 ? -1 : 1) * m.wildSize : gauss(rng) * m.formSd);

  const side = (team, base, venue) => {
    const f = form(), gk = gauss(rng) * m.keeperFormSd;
    return { team: normalizeTeam(team), base, kickoffFit: base.styleFit ?? 0.5, venue, form: f, gkForm: gk,
      goals: 0, reds: 0, xg: 0, shots: 0, shotsOnTarget: 0, possession: 0, off: new Set(), booked: new Set() };
  };
  const sides = {
    home: side(home, ratings?.home || teamRatings(home, competition, { cfg }), neutral ? 'neutral' : 'home'),
    away: side(away, ratings?.away || teamRatings(away, competition, { cfg }), neutral ? 'neutral' : 'away'),
  };
  const todays = s => ({
    team: s.team,
    ratings: { attack: s.base.attack + s.form, midfield: s.base.midfield + s.form,
      defence: s.base.defence + s.form + cfg.ratings.keeperShare * s.gkForm, styleFit: s.base.styleFit, execution: s.base.execution },
  });
  const rate = {};
  let tempoWhenLevel = 1;
  const refresh = () => {
    sides.home.possessionBias = possessionBias(PLAYSTYLES[sides.home.team.playstyle]);
    sides.away.possessionBias = possessionBias(PLAYSTYLES[sides.away.team.playstyle]);
    rate.home = expectedGoals(todays(sides.home), todays(sides.away), { competition, venue: sides.home.venue, cfg });
    rate.away = expectedGoals(todays(sides.away), todays(sides.home), { competition, venue: sides.away.venue, cfg });
    const levelTempo = (side, opponent) => {
      const plan = cfg.playstyleCalibration?.[side.team.playstyle];
      const controlTempo = side.venue === 'away' ? plan?.awayTempoWhenLevel
        : side.venue === 'home' ? plan?.homeTempoWhenLevel : undefined;
      if (controlTempo !== undefined)
        return 1 + (controlTempo - 1) * midfieldControl(side.base.midfield, opponent.base.midfield);
      return plan?.tempoWhenLevel;
    };
    const homeTempo = levelTempo(sides.home, sides.away), awayTempo = levelTempo(sides.away, sides.home);
    tempoWhenLevel = Math.max(homeTempo ?? awayTempo ?? 1, awayTempo ?? homeTempo ?? 1);
  };
  refresh();

  const events = [];
  const fouls = [];
  // Index these cumulative samples by completed minute, including kick-off.
  const liveStats = opts.recordLiveStats ? [[50, 0, 0, 0, 0, 0, 0]] : null;
  let minute = 0;
  const onPitch = s => s.team.players.filter(p => !s.off.has(p.pid));

  function attacker(s, penalty) {
    const weight = p => {
      const slot = formationsOf(cfg)[s.team.formation][s.team.players.indexOf(p)];
      const role = rolesOf(p)[0];
      const aerial = !penalty && (role==='stopper'||role==='target') ? PLAYSTYLES[s.team.playstyle].traits?.deadBall ?? 0 : 0;
      return SCORER[role] * (0.15 + LINE[slot.pos][0] + .13*aerial) * ((p.shooting ?? p.ovr) / 80) ** (penalty ? 8 : 3);
    };
    return pick(onPitch(s), weight, rng);
  }

  function goal(key, penalty, scorer) {
    const s = sides[key];
    s.goals++;
    const weigh = (table, p) => {
      const slot = formationsOf(cfg)[s.team.formation][s.team.players.indexOf(p)];
      return table[rolesOf(p)[0]] * (0.15 + LINE[slot.pos][0]) * ((p.passing ?? p.ovr) / 80) ** 3;
    };
    const assist = !penalty && rng() < 0.75
      ? pick(onPitch(s).filter(p => p !== scorer && p.pos[0] !== 'GK'), p => weigh(ASSIST, p), rng) : null;
    events.push({ minute, type: 'goal', side: key, player: scorer.name, cardId: scorer.id,
      assist: assist?.name ?? null, assistCardId: assist?.id, penalty });
  }

  function tick(key, other) {
    const s = sides[key], o = sides[other];
    let r = rate[key];
    r *= 0.8 + 0.4 * Math.min(minute, 90) / 90;               // more goals late on (averages 1.0 over 90')
    if (minute > m.stateAfter) {                               // game state
      const margin = s.goals - o.goals + (key === 'home' ? lead : -lead);
      if (margin > 0) r *= m.leading;
      else if (margin < 0) r *= m.trailing;
      else r *= (m.tied ?? 1) * tempoWhenLevel;
    }
    const matchLead = s.goals - o.goals;                        // teams with a clear lead take fewer risks
    if (m.largeLead !== undefined && matchLead >= 3) r *= m.largeLead ** (matchLead - 2);
    if (minute > 90) r *= 0.9;                                 // tired legs in extra time
    r *= m.redOwn ** s.reds * m.redOpp ** o.reds;
    s.xg += r / 90;

    const penRate = m.penaltyPerTeam * clamp(r / 1.35, 0.5, 1.8);
    if (rng() < penRate / 90) {
      const kicker = attacker(s, true);
      s.shots++;
      if (rng() < m.penaltyScore) {
        s.shotsOnTarget++;
        goal(key, true, kicker);
      } else events.push({ minute, type: 'penaltyMissed', side: key, player: kicker.name, cardId: kicker.id });
    }
    const conversion = m.shotConversion ?? 0.14;
    if (rng() < Math.max(0.05, r - penRate * m.penaltyScore) / (90 * conversion)) {
      s.shots++;
      const outcome = rng();
      const onTarget = m.shotOnTarget ?? 0.36;
      if (outcome < onTarget) s.shotsOnTarget++;
      if (outcome < conversion) goal(key, false, attacker(s, false));
      else if (outcome < onTarget && rng() < 0.42) {
        const keeper = o.team.players[0];
        events.push({ minute, type: 'save', side: other, player: keeper.name, cardId: keeper.id });
      }
    }

    const aggression = PLAYSTYLES[s.team.playstyle].aggression * (s.team.mindset === 'ultraAttacking' ? 1.1 : 1);
    const cardRoll = rng();
    const cardChance = (1.6 + m.redPerTeam) * aggression / 90;
    if (cardRoll >= Math.max(cardChance, 0.04) && cardRoll < 0.11) {
      const outfield = onPitch(s).slice(1);
      const offender = outfield[Math.floor((cardRoll - 0.04) / 0.07 * outfield.length)];
      if (offender) fouls.push({ minute, type: 'foul', side: key, player: offender.name, cardId: offender.id });
    }
    if (cardRoll < cardChance) {
      const p = pick(onPitch(s).slice(1), x => (rolesOf(x)[0] === 'winner' || rolesOf(x)[0] === 'stopper' ? 2 : 1), rng);
      const alreadyBooked = s.booked.has(p.pid);
      const secondYellow = alreadyBooked && rng() < 0.35;
      if (s.reds < 2 && (secondYellow || cardRoll < m.redPerTeam * aggression * 0.55 / 90)) {
        s.off.add(p.pid); s.reds++;
        events.push({ minute, type: 'red', side: key, player: p.name, cardId: p.id, secondYellow });
      } else if (!alreadyBooked) {
        s.booked.add(p.pid);
        events.push({ minute, type: 'yellow', side: key, player: p.name, cardId: p.id });
      }
    }
  }

  const api = {
    playTo(until) {
      while (minute < until) {
        minute++;
        const [h, a] = [sides.home, sides.away];
        const p = clamp(0.5 + (h.base.midfield - a.base.midfield) / 120 + (a.reds - h.reds) * 0.035 +
          h.possessionBias - a.possessionBias, 0.29, 0.71);
        h.possession += p;
        a.possession += 1 - p;
        const order = rng() < 0.5 ? ['home', 'away'] : ['away', 'home'];
        tick(order[0], order[1]); tick(order[1], order[0]);
        if (liveStats) liveStats.push([Math.round(h.possession / minute * 100), h.shots, a.shots,
          h.shotsOnTarget, a.shotsOnTarget, Math.round(h.xg * 100) / 100, Math.round(a.xg * 100) / 100]);
      }
      return api.result();
    },
    /**
     * Change mindset, playstyle or formation mid-match (halftime talk, substitutions screen...).
     * Picking a mindset alone selects that mindset's first playstyle, like the dropdown. Picking a playstyle alone
     * also moves the mindset to the one it belongs to. A new formation re-slots the 11 cards with autoArrange.
     * Playstyle fit and chemistry are recomputed.
     */
    setTactics(key, { mindset, playstyle, formation } = {}) {
      const t = sides[key].team;
      if (mindset) mindset = MINDSET_ALIAS[mindset] ?? mindset;
      // check everything first, so a bad value changes nothing
      if (mindset && !Object.hasOwn(MINDSETS, mindset)) throw new Error(`Unknown mindset ${mindset}`);
      if (playstyle && !Object.hasOwn(PLAYSTYLES, playstyle)) throw new Error(`Unknown playstyle ${playstyle}`);
      if (mindset && playstyle && PLAYSTYLES[playstyle].mindset !== mindset)
        throw new Error(`${playstyle} belongs to the ${PLAYSTYLES[playstyle].mindset} mindset, not ${mindset}`);
      if (formation && !Object.hasOwn(formationsOf(cfg), formation)) throw new Error(`Unknown formation ${formation}`);
      if (mindset) { t.mindset = mindset; t.playstyle = DEFAULT_PLAYSTYLE[mindset]; }
      if (playstyle) { t.playstyle = playstyle; t.mindset = PLAYSTYLES[playstyle].mindset; }
      if (formation) {
        t.formation = formation;
        t.players = arrange(t.players, formation, cfg);
      }
      const r = teamRatings(t, competition, { cfg });
      // Forgiveness grows with the clock (none at kickoff, full from minute 60), so an early switch cannot be abused.
      const lost = Math.max(0, sides[key].kickoffFit - r.styleFit);
      const back = lost * m.switchGrace * Math.min(1, minute / 60) * cfg.ratings.styleFitRange;
      sides[key].base = { ...r, attack: r.attack + back, midfield: r.midfield + back,
        defence: r.defence + back * (1 - cfg.ratings.keeperShare) };
      refresh();
    },
    result() {
      return {
        minute, score: [sides.home.goals, sides.away.goals], events: [...events], fouls: [...fouls],
        xg: [sides.home.xg, sides.away.xg], reds: [sides.home.reds, sides.away.reds],
        shots: [sides.home.shots, sides.away.shots], shotsOnTarget: [sides.home.shotsOnTarget, sides.away.shotsOnTarget],
        possession: minute ? sides.home.possession / minute : 0.5,
        ...(liveStats && {liveStats: [...liveStats]}),
      };
    },
    shootout() {
      return shootout(sides.home.team, sides.away.team, rng, cfg,
        [onPitch(sides.home), onPitch(sides.away)]);
    },
    rng,
  };
  return api;
}

export function simulateMatch(home, away, opts = {}) {
  return createMatch(home, away, opts).playTo(90);
}

export function penaltyShootout(a, b, rng, { cfg = CONFIG } = {}) {
  return shootout(a, b, rng, cfg).score;
}

function shootout(a, b, rng, cfg, active = [a.players, b.players]) {
  const skill = p => (p.shooting ?? p.ovr) + (p.pos[0] === 'ST' ? 3 : 0);
  const count = Math.min(...active.map(players => players.length));
  const [ta, tb] = active.map(players => [...players].sort((x, y) => skill(y) - skill(x)).slice(0, count));
  const prob = (kicker, keeper) => clamp(cfg.match.shootoutScore + cfg.match.shootoutKicker * (kicker.ovr - 85) - cfg.match.shootoutKeeper * (keeper.ovr - 85), 0.6, 0.88);
  const score = [0, 0], taken = [0, 0], events = [];
  for (let i = 0; i < 100; i++) {
    for (const [k, list, keeper] of [[0, ta, b.players[0]], [1, tb, a.players[0]]]) {
      const kicker = list[i % list.length];
      const scored = rng() < prob(kicker, keeper);
      if (scored) score[k]++;
      events.push({ minute: 121 + events.length, type: 'shootout', side: k === 0 ? 'home' : 'away',
        player: kicker.name, cardId: kicker.id, scored });
      taken[k]++;
      if (i < 5 && (score[0] > score[1] + (5 - taken[1]) || score[1] > score[0] + (5 - taken[0]))) return { score, events };
    }
    if (i >= 4 && score[0] !== score[1]) return { score, events };
  }
  const winner = Number(rng() >= 0.5);
  for (const [i, kicker] of [[0, ta[100 % ta.length]], [1, tb[100 % tb.length]]]) {
    const scored = i === winner;
    score[i] += Number(scored);
    events.push({ minute: 121 + events.length, type: 'shootout', side: i === 0 ? 'home' : 'away',
      player: kicker.name, cardId: kicker.id, scored });
  }
  return { score, events };
}

/** Knockout tie. legs: 1 or 2. Returns { winner: 0 (a) | 1 (b), aggregate, legs, penalties }. */
export function playTie(a, b, { legs = 1, awayGoals = false, ...opts } = {}) {
  const rng = opts.rng || makeRng(opts.seed);
  const common = { ...opts, rng };
  const results = [];
  const aggregate = [0, 0];
  let last, flipped = false;
  if (legs === 2) {
    const first = simulateMatch(a, b, { ...common, neutral: false });
    results.push(first);
    aggregate[0] += first.score[0]; aggregate[1] += first.score[1];
    flipped = true;
    last = createMatch(b, a, { ...common, neutral: false,
      lead: first.score[1] - first.score[0],
      ratings: opts.ratings && { home: opts.ratings.away, away: opts.ratings.home } });
  } else {
    last = createMatch(a, b, { ...common, neutral: opts.neutral ?? true });
  }
  const total = res => flipped
    ? [aggregate[0] + res.score[1], aggregate[1] + res.score[0]]
    : [res.score[0], res.score[1]];
  const awayWinner = res => {
    if (!awayGoals || legs !== 2) return null;
    const aAway = res.score[1], bAway = results[0].score[1];
    return aAway === bAway ? null : aAway > bAway ? 0 : 1;
  };
  let res = last.playTo(90), agg = total(res);
  let winner = agg[0] !== agg[1] ? (agg[0] > agg[1] ? 0 : 1) : awayWinner(res);
  let penalties = null;
  if (winner === null) {
    res = last.playTo(120); agg = total(res);
    winner = agg[0] !== agg[1] ? (agg[0] > agg[1] ? 0 : 1) : awayWinner(res);
  }
  if (winner === null) {
    const shoot = last.shootout();
    penalties = flipped ? [...shoot.score].reverse() : shoot.score;
    res = { ...res, events: [...res.events, ...shoot.events] };
    winner = penalties[0] > penalties[1] ? 0 : 1;
  }
  results.push(res);
  return { winner, aggregate: agg, legs: results, penalties };
}

/**
 * Round-robin. legs: 2 = league season (home and away), 1 = group stage.
 * Teams gain familiarity as the season goes on (matchesTogether grows, ratings refresh every `gelEvery` rounds).
 */
export function simulateLeague(teams, { competition = 'premierLeague', seed, cfg = CONFIG, gelEvery = 5, legs = 2, schedule, tacticsAt, prepareFixture, recordLiveStats } = {}) {
  const rng = makeRng(seed);
  const squads = teams.map(t => ({ ...normalizeTeam(t), matchesTogether: t.matchesTogether || 0 }));
  const table = squads.map((t, i) => ({ i, name: t.name, P: 0, W: 0, D: 0, L: 0, GF: 0, GA: 0, Pts: 0 }));
  const ids = squads.map((_, i) => i);
  if (ids.length % 2) ids.push(-1);
  const n = ids.length, first = [];
  for (let r = 0; r < n - 1; r++) {
    const round = [];
    for (let k = 0; k < n / 2; k++) {
      const x = ids[k], y = ids[n - 1 - k];
      if (x >= 0 && y >= 0) round.push(r % 2 ? [y, x] : [x, y]);
    }
    first.push(round);
    ids.splice(1, 0, ids.pop());
  }
  const rounds = schedule ?? (legs === 1 ? first : [...first, ...first.map(r => r.map(([h, a]) => [a, h]))]);
  let ratings = [];
  const fixtures = [];
  rounds.forEach((round, r) => {
    if (r % gelEvery === 0) ratings = squads.map(t => teamRatings(t, competition, { cfg }));
    for (const [h, a] of round) {
      const homeTactics = tacticsAt?.(h, r), awayTactics = tacticsAt?.(a, r);
      const homePlan = homeTactics ? { ...squads[h], ...homeTactics } : squads[h];
      const awayPlan = awayTactics ? { ...squads[a], ...awayTactics } : squads[a];
      const plans = prepareFixture?.(h, a, homePlan, awayPlan, r);
      const home = plans?.[0].plan ?? homePlan, away = plans?.[1].plan ?? awayPlan;
      const homeRatings = homeTactics || home !== homePlan ? teamRatings(home, competition, { cfg }) : ratings[h];
      const awayRatings = awayTactics || away !== awayPlan ? teamRatings(away, competition, { cfg }) : ratings[a];
      const res = createMatch(home, away, { competition, neutral: !!COMPETITIONS[competition]?.neutral, rng, cfg,
        ratings: { home: homeRatings, away: awayRatings }, recordLiveStats }).playTo(90);
      fixtures.push({ round: r + 1, home: h, away: a, ...res, ratings: [homeRatings, awayRatings], ...(plans && {plans}) });
      const [x, y] = res.score;
      for (const [row, gf, ga] of [[table[h], x, y], [table[a], y, x]]) {
        row.P++; row.GF += gf; row.GA += ga;
        if (gf > ga) { row.W++; row.Pts += 3; } else if (gf === ga) { row.D++; row.Pts++; } else row.L++;
      }
      squads[h].matchesTogether++; squads[a].matchesTogether++;
    }
  });
  table.sort((p, q) => q.Pts - p.Pts || (q.GF - q.GA) - (p.GF - p.GA) || q.GF - p.GF);
  return { table, fixtures, teams: squads };   // teams: same order as the input, with matchesTogether grown by the season
}

/** Win / draw / loss odds by Monte Carlo. Use it for a scouting screen or to tune difficulty. */
export function predict(home, away, { n = 2000, seed = 'predict', competition = 'ucl', cfg = CONFIG, ...opts } = {}) {
  const rng = makeRng(seed);
  const ratings = { home: teamRatings(home, competition, { cfg }), away: teamRatings(away, competition, { cfg }) };
  const out = { homeWin: 0, draw: 0, awayWin: 0, goals: [0, 0] };
  for (let i = 0; i < n; i++) {
    const { score: [x, y] } = createMatch(home, away, { ...opts, competition, cfg, rng, ratings }).playTo(90);
    if (x > y) out.homeWin++; else if (x === y) out.draw++; else out.awayWin++;
    out.goals[0] += x; out.goals[1] += y;
  }
  return { homeWin: out.homeWin / n, draw: out.draw / n, awayWin: out.awayWin / n,
    goals: [out.goals[0] / n, out.goals[1] / n], ratings };
}

/* ───────────── arranging the XI, picking tactics ───────────── */

/** Reorder 11 cards so each sits in its best formation slot (optimal assignment, Hungarian algorithm). */
export function autoArrange(players, formation, { cfg = CONFIG } = {}) {
  const slots = formationsOf(cfg)[formation];
  if (!slots) throw new Error(`Unknown formation ${formation}`);
  if (players.length !== 11) throw new Error('need 11 players');
  // cost[player][slot] = minus the rating the player would give in that slot
  const cost = players.map(p => slots.map(sl => -(p.ovr + positionPenalty(p, sl.pos))));
  const n = 11;
  const u = Array(n + 1).fill(0), v = Array(n + 1).fill(0), owner = Array(n + 1).fill(0), way = Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let j0 = 0;
    const minv = Array(n + 1).fill(Infinity), used = Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = owner[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) if (!used[j]) {
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[owner[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (owner[j0] !== 0);
    do { const j1 = way[j0]; owner[j0] = owner[j1]; j0 = j1; } while (j0);
  }
  const line = Array(n);
  for (let j = 1; j <= n; j++) line[j - 1] = players[owner[j] - 1];
  return line;
}

/** Try every formation (each with its best XI arrangement) and return the strongest for the given playstyle. */
export function bestFormation(players, { competition = 'ucl', playstyle = 'adaptiveMidBlock',
  matchesTogether = 0, cfg = CONFIG, formations = Object.keys(formationsOf(cfg)) } = {}) {
  let best = null;
  const mindset = PLAYSTYLES[playstyle].mindset;
  for (const formation of formations) {
    const arranged = arrange(players, formation, cfg);
    const ratings = teamRatings({ name: '', formation, players: arranged, mindset, playstyle, matchesTogether }, competition, { cfg });
    if (!best || ratings.overall > best.ratings.overall) best = { formation, players: arranged, ratings };
  }
  return best;
}

/**
 * Assistant manager. Ranks every playstyle (each one brings its own mindset) for `team` against `opponent`,
 * optionally in several formations, by expected result over 90 minutes. The same numbers the opponent AI uses.
 * Returns [{ formation, mindset, playstyle, fit, xg:[mine,theirs], win, draw, loss, score }] best first.
 * objective: 'points' (league, 3/1/0) or 'win' (knockout: win + half the draws).
 * venue is from `team`'s point of view: 'home' | 'away' | 'neutral'.
 */
export function adviseTactics(team, opponent, { competition = 'ucl', venue = 'neutral', objective = 'points',
  formations = [team.formation], cfg = CONFIG, top = 3, playstyles = PLAYSTYLE_LIST } = {}) {
  validateTeam(opponent, { cfg });
  const oppT = normalizeTeam(opponent);
  const oppR = teamRatings(oppT, competition, { cfg });
  const oppVenue = venue === 'home' ? 'away' : venue === 'away' ? 'home' : 'neutral';
  const out = [];
  // Role coverage depends on the eleven players, so it can be shared by every candidate shape.
  const roleFits = new Map(playstyles.map(id=>[id,rawStyleFit(team,id)]));
  for (const formation of formations) {
    const players = formation === team.formation ? team.players : arrange(team.players, formation, cfg);
    const shaped = { ...team, formation, players };
    const base = baseParts(shaped, competition, cfg);
    const profile = attributeProfile(shaped, cfg);
    const execution = cfg.ratings.contextualTactics ? profile?.execution() : undefined;
    for (const id of playstyles) {
      const t = { ...shaped, mindset: PLAYSTYLES[id].mindset, playstyle: id };
      const fit = styleFitParts(t, cfg, roleFits.get(id), profile?.fit(id)).total;
      const bonus = (fit - 0.5) * cfg.ratings.styleFitRange;
      const mine = { team: t, ratings: {
        attack: lineTotal(base.attack, bonus), midfield: lineTotal(base.midfield, bonus),
        defence: lineTotal(base.defence, bonus * (1 - base.ks)), styleFit: fit, execution,
      } };
      const xgA = expectedGoals(mine, { team: oppT, ratings: oppR }, { competition, venue, cfg });
      const xgB = expectedGoals({ team: oppT, ratings: oppR }, mine, { competition, venue: oppVenue, cfg });
      const o = poissonOutcome(xgA, xgB, 10, cfg.legacyTactics);
      out.push({ formation, mindset: t.mindset, playstyle: id, fit, xg: [xgA, xgB], win: o.w, draw: o.d, loss: o.l,
        score: objective === 'points' ? 3 * o.w + o.d : o.w + 0.5 * o.d });
    }
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, top);
}

/**
 * Real managers are conservative: at equal strength they play a balanced game, favourites press, underdogs sit deep.
 * Pure expected-points maths does not know that (more goals = fewer draws = more points, so it drifts to attacking
 * everywhere and inflates league scoring by ~20%). This small "cost" per mindset, in expected points, is the prior
 * the AI manager applies on top of the advisor's numbers: an attacking or defensive mindset has to be clearly better
 * to be chosen. Tune it with the `caution` option (0 = a perfect optimiser, 1 = default, 2 = very conservative).
 */
export const AI_CAUTION = { ultraDefensive: 0.03, defensive: 0.02, balanced: 0, attacking: 0.02, ultraAttacking: 0.04 };
/**
 * Default `caution` for blind mode. A season-long team identity (no known opponent) should be steady: real clubs do not commit
 * a whole season to an extreme mindset. Measured on 20-team seasons: caution 1 makes ~55% of clubs attack and leagues score
 * ~23% above real life; caution 6 leaves ~5-10% attacking and lands within ~5% of the Premier League / La Liga / Bundesliga
 * goal averages (node calibrate.mjs league).
 */
export const AI_BLIND_CAUTION = 6;

/**
 * Opponent AI. Fair by design: same information as the player, no hidden buffs. It plays the best formation
 * (optional) + playstyle by the advisor's maths, minus a small conservatism cost (see AI_CAUTION).
 * level 1 = always the best option; lower levels pick randomly among a shrinking share of the options
 * (level 0 = random tactics), so you can sell difficulty tiers. caution: see AI_CAUTION (default 1, or AI_BLIND_CAUTION
 * in blind mode).
 * blind: true = the opponent is unknown (a season-long team identity in a simulated league): playstyle counters are
 * ignored and the AI picks by squad fit, formation and mindset only, with a steadier prior. Leave it false for a real
 * fixture, where the AI counters the opponent it is actually about to face.
 */
export function aiTactics(team, opponent, competition = 'ucl', { cfg = CONFIG, pickFormation = false, level = 1,
  rng = Math.random, venue = 'neutral', objective = 'points', blind = false, caution = blind ? AI_BLIND_CAUTION : 1,
  formationChoices, playstyleChoices, competitiveChoices = 1 } = {}) {
  const dcfg = blind ? { ...cfg, match: { ...cfg.match, styleEdge: 0 } } : cfg;
  const all = adviseTactics(team, opponent, { competition, venue, objective, cfg: dcfg, top: 9999,
    formations: formationChoices ?? (pickFormation ? (cfg.legacyTactics ? LEGACY_FORMATION_LIST : Object.keys(formationsOf(cfg))) : [team.formation]),
    playstyles: playstyleChoices ?? (cfg.legacyTactics ? legacyPlaystyles : PLAYSTYLE_LIST) });
  const adj = o => o.score - caution * AI_CAUTION[o.mindset];
  all.sort((x, y) => adj(y) - adj(x));
  const k = level >= 1 ? 1 : Math.max(1, Math.round(1 + (1 - level) ** 2 * (all.length - 1)));
  const withinReach = competitiveChoices > 1 ? all.slice(0, competitiveChoices).filter(o => adj(all[0]) - adj(o) <= .12).length : 1;
  const choices = Math.max(k, withinReach);
  const choice = all[choices === 1 ? 0 : Math.floor(rng() * choices)];
  const players = choice.formation === team.formation ? team.players : arrange(team.players, choice.formation, cfg);
  return { ...team, formation: choice.formation, players, mindset: choice.mindset, playstyle: choice.playstyle };
}

/**
 * Ready-made skill/surprise settings. Same engine, different difficulty feel (see calibrate.mjs sections 12 and 14).
 * Getters, so they always reflect the CONFIG values you have set by now.
 */
export const PRESETS = {
  get realistic() { return tuneConfig({ skill: 1, surprise: 1, tactics: 1 }); },        // real-football randomness
  get skillful()  { return tuneConfig({ skill: 1.4, surprise: 0.7, tactics: 1.8 }); },  // good managers win clearly more, upsets still happen
  get arcade()    { return tuneConfig({ skill: 1.9, surprise: 0.5, tactics: 2.6 }); },  // the better squad + the better manager usually win; upsets are rare spikes
  // your "high football IQ wins almost everything" mode: draft, chemistry and tactics all weigh heavily, upsets still possible
  get mastermind() { return tuneConfig({ skill: 2.4, surprise: 0.4, tactics: 4, chemistry: 2 }); },
};
