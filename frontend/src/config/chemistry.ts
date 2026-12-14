/**
 * TEAM CHEMISTRY ENGINE (20 - 100), scenario based, with partial chemistry
 * Pure function: no database calls, no dependencies, no hardcoded data.
 *
 *   mixed team        score = scenario base
 *                           + squad bonus   (up to 60% of the range: teammates, success)
 *                           + partial bonus (up to 40% of the range: country, club history)
 *   never teammates   the whole range comes from partial links
 *   full real squad   90 - 99 by round reached, 100 for champions
 *
 * Scenario ranges never overlap, so a better scenario always scores higher.
 *
 * WHAT YOUR BACKEND PASSES IN
 *   team    the picked players
 *   squads  EVERY squad-season that contains ANY of the picked players
 */

// ---------------------------------------------------------------- SCENARIOS
// "core" = the most picked players found together in ONE squad-season.
// The 11-player examples come from CORE_TIERS below.

export const SCENARIOS = {
  NO_CONNECTION: { base: 20, max: 20 },   // nothing in common
  INDIRECT_ONLY: { base: 20, max: 29.9 }, // never teammates, partial links only
  SCATTERED:     { base: 30, max: 44.9 }, // core of 2-3 out of 11
  SMALL_CORE:    { base: 45, max: 59.9 }, // core of 4-5
  HALF_CORE:     { base: 60, max: 69.9 }, // core of 6-7
  BIG_CORE:      { base: 70, max: 79.9 }, // core of 8-9
  NEAR_FULL:     { base: 80, max: 85.9 }, // core of 10
  ALL_CONNECTED: { base: 86, max: 89.9 }, // every pair played together, never all in one squad
  FULL_SQUAD:    { base: 90, max: 99 },   // one real squad, no trophy
  CHAMPIONS:     { base: 100, max: 100 }, // one real squad, won
};

export type ScenarioName = keyof typeof SCENARIOS;

// Convert the historical score to the match model's pre-cap chemistry units.
export const chemistryRatingOffset = (score: number): number => (score - SCENARIOS.SCATTERED.base) * 0.4;

// PARTIAL CHEMISTRY: links that don't need a shared squad. 0 to 1 per pair.
export const PARTIAL_LINKS = {
  NATION_AND_CLUB: 1, // same country AND same club/franchise in different seasons
  NATION: 0.6,        // same country, any era
  CLUB: 0.4,          // same club/franchise in different seasons
};

// coreRatio = (core - 1) / (team size - 1), so any team size works.
// A tier applies when from < coreRatio <= to.
const CORE_TIERS: { name: ScenarioName; from: number; to: number }[] = [
  { name: "SCATTERED",  from: 0,   to: 0.2 },
  { name: "SMALL_CORE", from: 0.2, to: 0.4 },
  { name: "HALF_CORE",  from: 0.4, to: 0.6 },
  { name: "BIG_CORE",   from: 0.6, to: 0.8 },
  { name: "NEAR_FULL",  from: 0.8, to: 1 },
];

// ---------------------------------------------------------------- TUNING KNOBS

export const CONFIG = {
  // How a mixed team's scenario range is split (adds up to 1)
  lanes: { squad: 0.6, partial: 0.4 },
  // Inside the squad share (adds up to 1)
  squad: {
    depth: 0.4,   // size of the core within the tier
    success: 0.4, // round reached + win rate of the core's squad
    links: 0.2,   // how many pairs across the team were teammates
  },
  partialCurve: 0.6, // below 1 = the first few partial links are worth more
  // Strength of a real teammate link (adds up to 1)
  link: { base: 0.75, tenure: 0.1, success: 0.15 },
  // How good a squad was (adds up to 1)
  quality: { stage: 0.7, winRate: 0.3 },
  winRateStageShare: 0.5, // full squad: win rate is worth up to half a round
  // Per-player score
  playerCurve: 0.6,
  partialPlayerWeight: 0.5, // partial pair vs teammate pair; keep below link.base
};

// ---------------------------------------------------------------- TYPES

export interface TeamPlayer {
  playerId: string;              // same id across all seasons and clubs
  nationality?: string | null;   // needed for country chemistry
}

export interface SquadMember {
  playerId: string;
  appearances?: number | null;   // 0 = never played, ignored. Leave empty if unknown.
}

export interface SquadSeason {
  squadId: string;               // unique per team + competition + season
  teamId: string;                // club / franchise / country
  competitionId: string;
  season: string | number;
  nationalTeam?: boolean;       // national squads can link teammates, but are not clubs
  members: SquadMember[];

  // How far the squad went. Higher is better.
  //   Knockout:  group = 0, R16 = 1, QF = 2, SF = 3, final = 4, winner = 5 (championStage = 5)
  //   League:    finishStage = totalTeams - position, championStage = totalTeams - 1
  finishStage: number;
  championStage: number;

  wins?: number | null;
  matchesPlayed?: number | null;
}

export type PartialChemistryKind = 'nationAndClub' | 'nation' | 'club';

export interface ChemistryBreakdown {
  scenario: ScenarioName;
  base: number;                  // default value of that scenario
  squadBonus: number;            // earned from teammates and their success
  partialBonus: number;          // earned from country / club history
  max: number;                   // ceiling of that scenario
  largestCore: number;
  linkedPairs: number;           // pairs who were teammates
  totalPairs: number;
  partialPairs: Record<PartialChemistryKind, number>;
}

export interface ChemistryResult extends ChemistryBreakdown {
  score: number;                 // 20 - 100, one decimal
  bonus: number;                 // squadBonus + partialBonus
  realSquadId: string | null;    // the squad that earned a 90+ score
  pairLinks: { playerA: string; playerB: string; sharedSquad: boolean; partialKind?: PartialChemistryKind }[];
  players: { playerId: string; chemistry: number }[]; // 0 - 10
}

export interface ChemistryOptions {
  // If set, only squads of this competition can earn 90 - 100.
  // Teammate links are still counted from every squad you pass in.
  competitionId?: string;
  // During a draft, score against the target XI rather than the filled slots.
  lineupSize?: number;
}

// ---------------------------------------------------------------- HELPERS

const clamp01 = (v: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

const round1 = (v: number): number => Math.round(v * 10) / 10;

const winRate = (s: SquadSeason): number =>
  s.matchesPlayed && s.matchesPlayed > 0 ? clamp01((s.wins ?? 0) / s.matchesPlayed) : 0;

const isChampion = (s: SquadSeason): boolean =>
  s.championStage > 0 && s.finishStage >= s.championStage;

const squadQuality = (s: SquadSeason): number => {
  const progress = s.championStage > 0 ? clamp01(s.finishStage / s.championStage) : 0;
  return CONFIG.quality.stage * progress + CONFIG.quality.winRate * winRate(s);
};

/** Score for a team that is 100% from one real squad. */
const realSquadScore = (s: SquadSeason): number => {
  if (isChampion(s)) return SCENARIOS.CHAMPIONS.base;
  const { base, max } = SCENARIOS.FULL_SQUAD;
  if (!(s.championStage > 0)) return base;
  const stage = Number.isFinite(s.finishStage) ? Math.max(0, s.finishStage) : 0;
  const progress = clamp01((stage + CONFIG.winRateStageShare * winRate(s)) / s.championStage);
  return Math.min(max, base + (SCENARIOS.CHAMPIONS.base - base) * progress);
};

/** True if two players were at the same club in two different seasons. */
const differentSeasons = (a: Set<string>, b: Set<string>): boolean =>
  a.size > 1 || b.size > 1 || [...a].some((season) => !b.has(season));

// ---------------------------------------------------------------- MAIN

export function calculateChemistry(
  team: TeamPlayer[],
  squads: SquadSeason[],
  options: ChemistryOptions = {},
): ChemistryResult {
  const n = team.length;
  const lineupSize = options.lineupSize ?? n;
  if (!Number.isInteger(lineupSize) || lineupSize < n) throw new Error("Invalid lineup size");
  const totalPairs = (lineupSize * (lineupSize - 1)) / 2;
  const indexOf = new Map(team.map((p, i) => [p.playerId, i]));

  if (indexOf.size !== n) throw new Error("The same player is picked twice");

  const nations = team.map((p) => p.nationality?.trim().toLowerCase() || null);

  // 1. Walk through every squad and see which picked players were in it
  const clubs = team.map(() => new Map<string, Set<string>>()); // teamId -> seasons
  const pairs = new Map<number, { seasons: Set<string>; bestQuality: number }>();
  const groups: { ratio: number; quality: number }[] = [];
  let largestCore = Math.min(1, n);
  let real: { score: number; squadId: string } | null = null;

  for (const squad of squads) {
    const found = new Set<number>();
    for (const m of squad.members) {
      const i = indexOf.get(m.playerId);
      if (i !== undefined && m.appearances !== 0) found.add(i);
    }
    const present = [...found].sort((a, b) => a - b);
    if (!squad.nationalTeam) for (const i of present) {
      const seasons = clubs[i].get(squad.teamId) ?? new Set<string>();
      clubs[i].set(squad.teamId, seasons.add(String(squad.season)));
    }
    if (present.length < 2) continue;

    const quality = squadQuality(squad);
    largestCore = Math.max(largestCore, present.length);
    groups.push({ ratio: (present.length - 1) / (lineupSize - 1), quality });

    const competitionOk =
      !options.competitionId || squad.competitionId === options.competitionId;
    if (present.length === lineupSize && competitionOk) {
      const score = realSquadScore(squad);
      if (!real || score > real.score) real = { score, squadId: squad.squadId };
    }

    for (let a = 0; a < present.length; a++) {
      for (let b = a + 1; b < present.length; b++) {
        const key = present[a] * n + present[b];
        const rec = pairs.get(key) ?? { seasons: new Set<string>(), bestQuality: 0 };
        // league + cup of the same year counts as ONE season together
        rec.seasons.add(`${squad.teamId}|${squad.season}`);
        rec.bestQuality = Math.max(rec.bestQuality, quality);
        pairs.set(key, rec);
      }
    }
  }

  // 2. Look at every pair: partial links and teammate strength
  const totals = new Array<number>(n).fill(0);
  const partialPairs = { nationAndClub: 0, nation: 0, club: 0 };
  const pairLinks: ChemistryResult['pairLinks'] = [];
  let partialSum = 0;
  let teammateSum = 0;

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sameNation = nations[i] !== null && nations[i] === nations[j];
      const sameClub = [...clubs[i]].some(([teamId, seasons]) => {
        const other = clubs[j].get(teamId);
        return other !== undefined && differentSeasons(seasons, other);
      });

      let partial = 0;
      let partialKind: PartialChemistryKind | undefined;
      if (sameNation && sameClub) {
        partial = PARTIAL_LINKS.NATION_AND_CLUB;
        partialKind = 'nationAndClub';
      } else if (sameNation) {
        partial = PARTIAL_LINKS.NATION;
        partialKind = 'nation';
      } else if (sameClub) {
        partial = PARTIAL_LINKS.CLUB;
        partialKind = 'club';
      }
      if (partialKind) partialPairs[partialKind]++;
      partialSum += partial;

      const rec = pairs.get(i * n + j);
      if (rec || partialKind) {
        pairLinks.push({ playerA: team[i].playerId, playerB: team[j].playerId, sharedSquad: Boolean(rec), partialKind });
      }
      let strength = partial * CONFIG.partialPlayerWeight;
      if (rec) {
        const tenure = 1 - 0.5 ** (rec.seasons.size - 1); // diminishing returns
        strength = CONFIG.link.base + CONFIG.link.tenure * tenure +
          CONFIG.link.success * rec.bestQuality;
        teammateSum += strength;
      }

      totals[i] += strength;
      totals[j] += strength;
    }
  }
  const share = (sum: number): number => (totalPairs > 0 ? clamp01(sum / totalPairs) : 0);
  const partialPart = share(partialSum) ** CONFIG.partialCurve;

  // 3. Pick the scenario
  let scenario: ScenarioName = "NO_CONNECTION";
  let squadPart: number | null = null; // only for mixed teams with teammates
  const coreRatio = lineupSize > 1 ? (largestCore - 1) / (lineupSize - 1) : 0;
  const bestQuality = (from: number): number =>
    groups.reduce(
      (best, g) => (g.ratio > from ? Math.max(best, g.quality) : best), 0);
  const blend = (depth: number, success: number): number =>
    clamp01(
      CONFIG.squad.depth * depth +
      CONFIG.squad.success * success +
      CONFIG.squad.links * share(teammateSum),
    );

  if (real) {
    scenario = real.score >= SCENARIOS.CHAMPIONS.base ? "CHAMPIONS" : "FULL_SQUAD";
  } else if (totalPairs > 0 && pairs.size === totalPairs) {
    scenario = "ALL_CONNECTED";
    squadPart = blend(coreRatio, bestQuality(0));
  } else if (pairs.size > 0) {
    const tier = CORE_TIERS.find((t) => coreRatio > t.from && coreRatio <= t.to)!;
    scenario = tier.name;
    squadPart = blend(
      (coreRatio - tier.from) / (tier.to - tier.from),
      bestQuality(tier.from),
    );
  } else if (partialPart > 0) {
    scenario = "INDIRECT_ONLY";
  }

  // 4. Place the team inside the scenario's range
  const { base, max } = SCENARIOS[scenario];
  const range = max - base;
  let squadPoints = 0;
  let partialPoints = 0;
  if (squadPart !== null) {
    squadPoints = range * CONFIG.lanes.squad * squadPart;
    partialPoints = range * CONFIG.lanes.partial * partialPart;
  } else if (scenario === "INDIRECT_ONLY") {
    partialPoints = range * partialPart;
  }

  const score = round1(real ? real.score : base + squadPoints + partialPoints);
  const bonus = round1(score - base);
  const partialBonus =
    real ? 0 : squadPoints === 0 ? bonus : round1(partialPoints);

  return {
    score,
    scenario,
    base,
    squadBonus: round1(bonus - partialBonus),
    partialBonus,
    bonus,
    max,
    realSquadId: real?.squadId ?? null,
    largestCore,
    linkedPairs: pairs.size,
    totalPairs,
    partialPairs,
    pairLinks,
    players: team.map((p, i) => ({
      playerId: p.playerId,
      chemistry: real
        ? 10
        : round1((lineupSize > 1 ? clamp01(totals[i] / (lineupSize - 1)) ** CONFIG.playerCurve : 0) * 10),
    })),
  };
}
