import { COMPETITIONS_META, FORMATIONS } from '../config/brand';
import { calculateChemistry, chemistryRatingOffset, type SquadSeason } from '../config/chemistry';
import { describeDraftChemistry } from '../config/chemistryDisplay';
import { canMovePlayer, playsRole } from '../config/positionRules';
import { PLAYSTYLES } from '../config/tactics';
import { inDraftEditionRange, MAX_FREE_SQUADS } from '../config/draftOptions';
import type {
  AlbumResponse,
  ArchiveSquadDetailResponse,
  ArchiveSquadsQuery,
  ArchiveSquadsResponse,
  BootstrapResponse,
  CreateFriendRoomRequest,
  CreateSessionRequest,
  DraftPickRequest,
  FriendRoomResponse,
  GameApiClient,
  RollSquadRequest,
  ScorerCompetition,
  ScorersResponse,
  SimulationAction,
  SubmitDisputeRequest,
  SubmitDisputeResponse,
  SwapSlotsRequest,
  UpdateSetupRequest,
} from '../types/api';
import type {
  ActiveSlotChemistryEdge,
  AlbumStickerEntry,
  CampaignStepNode,
  CompetitionCode,
  DraftCard,
  DraftRosterStatus,
  DraftSession,
  DraftSlotAssignment,
  DraftSquad,
  FixtureSummary,
  FormationId,
  KnockoutTie,
  MatchEventItem,
  PitchSlotRole,
  PositionLine,
  SimulationSnapshot,
  StandingRow,
  TournamentSticker,
} from '../types/game';
import { ApiClientError } from './httpClient';

interface PreviewChemistryIndex {
  competitions: string[];
  squads: [string, string, number, number, number, number, number, number, number][];
  players: Record<string, [string | null, number[]]>;
}

interface CompetitionStatsMeta {
  competition: CompetitionCode;
  datasetTitle: string;
  scope: string;
  editionsCount: number;
  yearRange: [number, number];
  teamsCount: number;
  squadsCount: number;
  playersCount: number;
  cardsCount: number;
  matchesCount: number;
}

interface MetaEntry {
  stats: CompetitionStatsMeta;
  formations: Array<{
    formation: FormationId;
    goalkeepers: number;
    defenders: number;
    midfielders: number;
    forwards: number;
  }>;
  editions: Array<{ edition_year: number; edition: string; status: string }>;
  showcase: Array<{
    slotIndex: number;
    role: PitchSlotRole;
    card: DraftCard;
  }>;
}

interface FullMetaBundle {
  ucl: MetaEntry;
  worldcup: MetaEntry;
  euro: MetaEntry;
  copa: MetaEntry;
}

type CompactCardTuple = [
  string, // 0 card_id
  string, // 1 player_id
  string, // 2 player_name
  string, // 3 date_of_birth
  string, // 4 nationality_code
  PositionLine, // 5 position
  string[], // 6 detailed_positions
  number[], // 7 shirt_numbers
  string, // 8 club_at_tournament
  number, // 9 appearances
  number, // 10 starts
  number, // 11 minutes_played
  number, // 12 goals
  number, // 13 recorded_assists
  number, // 14 recorded_red_cards
  string[], // 15 awards
  number, // 16 ovr
  number, // 17 pace
  number, // 18 shooting
  number, // 19 passing
  number, // 20 dribbling
  number, // 21 defending
  number, // 22 physicality
  number, // 23 goalkeeping
  string, // 24 rating_method
  string, // 25 rating_source
  number, // 26 rating_source_edition
  string, // 27 rating_snapshot
  string[], // 28 estimated_attributes
  number, // 29 played_in_edition
  number, // 30 ovr_is_modeled
  DraftCard['card_timeline_status'], // 31 card_timeline_status
  number, // 32 position_is_estimated
  PositionLine | 'UNK', // 33 historical_position
  DraftRosterStatus, // 34 draft_roster_status
  profile?: [
    PitchSlotRole[],
    string,
    string,
    NonNullable<DraftCard['tier']>,
    number,
    number,
    number,
    string,
    string,
    number?,
  ],
];

function chemBucketIndex(playerId: string): number {
  const bytes = new TextEncoder().encode(playerId);
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % 32;
}

function hashSeedString(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function hydrateCard(squad: DraftSquad, t: CompactCardTuple): DraftCard {
  const [positions, position_basis, position_evidence, tier, gameOvr, tier_min, tier_max, game_rating_basis, game_rating_evidence, provisional] = t[35] ?? [];
  return {
    competition: squad.competition,
    squad_id: squad.squad_id,
    card_id: t[0],
    edition: squad.edition,
    edition_status: squad.edition_status,
    team_name: squad.team_name,
    team_code: squad.team_code,
    player_name: t[2],
    date_of_birth: t[3],
    nationality_code: t[4],
    edition_year: squad.edition_year,
    team_id: squad.team_id,
    player_id: t[1],
    position: t[5],
    detailed_positions: t[6],
    shirt_numbers: t[7],
    club_at_tournament: t[8],
    appearances: t[9],
    starts: t[10],
    minutes_played: t[11],
    goals: t[12],
    recorded_assists: t[13],
    recorded_red_cards: t[14],
    awards: t[15],
    ovr: gameOvr ?? t[16],
    archive_ovr: t[16],
    positions,
    position_basis,
    position_evidence,
    tier,
    tier_min,
    tier_max,
    game_rating_basis,
    game_rating_evidence,
    rating_provisional: provisional === undefined ? undefined : Boolean(provisional),
    legend: tier ? tier !== 'standard' : undefined,
    pace: t[17],
    shooting: t[18],
    passing: t[19],
    dribbling: t[20],
    defending: t[21],
    physicality: t[22],
    goalkeeping: t[23],
    rating_method: t[24],
    rating_source: t[25],
    rating_source_edition: t[26],
    rating_snapshot: t[27],
    estimated_attributes: t[28],
    played_in_edition: Boolean(t[29]),
    ovr_is_modeled: Boolean(t[30]),
    card_timeline_status: t[31],
    position_is_estimated: Boolean(t[32]),
    historical_position: t[33],
    draft_roster_status: t[34],
  };
}

/**
 * Pure Frontend Full-Dataset Adapter (Static Edition-Sharded JSON).
 * Loads all 3,512 UCL squads (73,204 cards) & 537 World Cup squads (12,228 cards)
 * exported into /data/* shards with zero backend server or prediction math.
 */
export class MockPreviewClient implements GameApiClient {
  private metaPromise: Promise<FullMetaBundle> | null = null;
  private squadsPromises = new Map<CompetitionCode, Promise<DraftSquad[]>>();
  private editionCardPromises = new Map<string, Promise<Record<string, CompactCardTuple[]>>>();
  private chemBucketPromises = new Map<string, Promise<Record<string, Record<string, number>>>>();
  private chemistryIndexPromises = new Map<CompetitionCode, Promise<PreviewChemistryIndex>>();

  private sessions = new Map<string, DraftSession>();
  private rollCursors = new Map<string, number>();
  private simulations = new Map<string, SimulationSnapshot>();
  private stageTransitionsShown = new Set<string>();
  private collectedStickers = new Map<
    CompetitionCode,
    Map<string, { bestOutcome: string; bestRecord: string; latestEdition: string; latestSeed: string; stickerId?: string }>
  >([
    [
      'ucl',
      new Map([
        [
          'uefa:50051',
          {
            bestOutcome: 'Quarter-finals',
            bestRecord: '6-2-1',
            latestEdition: '2016–17',
            latestSeed: '#UCL-DEMO',
          },
        ],
        [
          'uefa:50058',
          {
            bestOutcome: 'Semi-finals',
            bestRecord: '8-2-2',
            latestEdition: '1988–89',
            latestSeed: '#UCL-DEMO',
          },
        ],
      ]),
    ],
    [
      'worldcup',
      new Map([
        [
          'wc:T-09',
          {
            bestOutcome: 'Champions',
            bestRecord: '7-0-0',
            latestEdition: '1970',
            latestSeed: '#WC-DEMO',
          },
        ],
        [
          'wc:T-03',
          {
            bestOutcome: 'Quarter-finals',
            bestRecord: '4-1-0',
            latestEdition: '1986',
            latestSeed: '#WC-DEMO',
          },
        ],
      ]),
    ],
  ]);

  private async fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    const res = await fetch(url, { signal });
    if (!res.ok) {
      throw new ApiClientError(res.status, {
        code: 'NETWORK_ERROR',
        message: `Failed to fetch static dataset shard (${url}).`,
      });
    }
    return (await res.json()) as T;
  }

  private loadMeta(signal?: AbortSignal): Promise<FullMetaBundle> {
    if (!this.metaPromise) {
      this.metaPromise = this.fetchJson<FullMetaBundle>('/data/meta.json', signal);
    }
    return this.metaPromise;
  }

  private loadSquads(comp: CompetitionCode, signal?: AbortSignal): Promise<DraftSquad[]> {
    let p = this.squadsPromises.get(comp);
    if (!p) {
      p = this.fetchJson<DraftSquad[]>(`/data/${comp}/squads.json`, signal);
      this.squadsPromises.set(comp, p);
    }
    return p;
  }

  private async loadCardsForSquad(squad: DraftSquad, signal?: AbortSignal): Promise<DraftCard[]> {
    const cacheKey = `${squad.competition}:${squad.edition_year}`;
    let p = this.editionCardPromises.get(cacheKey);
    if (!p) {
      p = this.fetchJson<Record<string, CompactCardTuple[]>>(
        `/data/${squad.competition}/cards/${squad.edition_year}.json`,
        signal
      );
      this.editionCardPromises.set(cacheKey, p);
    }
    const yearMap = await p;
    const tuples = yearMap[squad.squad_id] ?? [];
    return tuples.map((t) => hydrateCard(squad, t));
  }

  private loadChemistryIndex(comp: CompetitionCode, signal?: AbortSignal) {
    let promise = this.chemistryIndexPromises.get(comp);
    if (!promise) {
      promise = this.fetchJson<PreviewChemistryIndex>(`/data/${comp}/lineup-chemistry.json`,signal).catch(error => {
        this.chemistryIndexPromises.delete(comp);
        throw error;
      });
      this.chemistryIndexPromises.set(comp,promise);
    }
    return promise;
  }

  private async loadChemMapForPlayers(
    comp: CompetitionCode,
    playerIds: string[],
    signal?: AbortSignal
  ): Promise<Map<string, Record<string, number>>> {
    const bucketIndices = [...new Set(playerIds.map(chemBucketIndex))];
    const result = new Map<string, Record<string, number>>();
    await Promise.all(
      bucketIndices.map(async (idx) => {
        const key = `${comp}:${idx}`;
        let p = this.chemBucketPromises.get(key);
        if (!p) {
          p = this.fetchJson<Record<string, Record<string, number>>>(
            `/data/${comp}/chem/${idx}.json`,
            signal
          );
          this.chemBucketPromises.set(key, p);
        }
        const bucketData = await p;
        for (const pid of playerIds) {
          if (bucketData[pid]) {
            result.set(pid, bucketData[pid]);
          }
        }
      })
    );
    return result;
  }

  private buildEmptySlots(formation: FormationId): DraftSlotAssignment[] {
    return FORMATIONS[formation].slots.map((s) => ({
      slotIndex: s.slotIndex,
      role: s.role,
      line: s.line,
      card: null,
      pickOrder: null,
    }));
  }

  private async computePreviewTelemetry(
    competition: CompetitionCode,
    slots: DraftSlotAssignment[],
    signal?: AbortSignal
  ) {
    const filled = slots.filter((s) => s.card !== null);
    if (filled.length === 0) {
      const chemistry = calculateChemistry([], [], { lineupSize: 11 });
      return {
        filledCount: 0,
        totalSlots: 11 as const,
        overallRating: null,
        attackRating: null,
        midfieldRating: null,
        defenseRating: null,
        chemistryScore: chemistry.score,
        chemistryBonus: 0,
        ...describeDraftChemistry(slots, [], chemistry),
      };
    }

    const avg = (items: DraftSlotAssignment[]) =>
      items.length > 0
        ? Math.round(items.reduce((acc, s) => acc + (s.card?.ovr ?? 0), 0) / items.length)
        : null;

    const pids = filled.map((s) => s.card!.player_id);
    const [chemMap,index] = await Promise.all([
      this.loadChemMapForPlayers(competition, pids, signal),
      this.loadChemistryIndex(competition, signal),
    ]);

    const activeEdges: ActiveSlotChemistryEdge[] = [];
    for (let i = 0; i < filled.length; i += 1) {
      for (let j = i + 1; j < filled.length; j += 1) {
        const a = filled[i];
        const b = filled[j];
        if (!a.card || !b.card) continue;
        const shared = chemMap.get(a.card.player_id)?.[b.card.player_id] ??
          chemMap.get(b.card.player_id)?.[a.card.player_id] ?? 0;
        const sameSquad = a.card.squad_id === b.card.squad_id;
        if (shared > 0) {
          activeEdges.push({
            fromSlotIndex: a.slotIndex,
            toSlotIndex: b.slotIndex,
            fromPlayerId: a.card.player_id,
            toPlayerId: b.card.player_id,
            sharedMatches: shared,
            tier: sameSquad ? 'edition' : 'career',
          });
        }
      }
    }

    const ovrAvg = avg(filled) ?? 0;
    const squads = new Map<number, SquadSeason>();
    const team = [...new Set(pids)].map(playerId => {
      const [nationality, memberships] = index.players[playerId] ?? [null,[]];
      for (const id of memberships) {
        let squad = squads.get(id);
        if (!squad) {
          const [squadId, teamId, comp, season, nationalTeam, finishStage, championStage, wins, matchesPlayed] = index.squads[id];
          squad = {squadId,teamId,competitionId:index.competitions[comp],season,nationalTeam:Boolean(nationalTeam),
            finishStage,championStage,wins,matchesPlayed,members:[]};
          squads.set(id,squad);
        }
        squad.members.push({playerId});
      }
      return {playerId,nationality};
    });
    const chemistry = calculateChemistry(team,[...squads.values()],{competitionId:competition,lineupSize:11});
    return {
      filledCount: filled.length,
      totalSlots: 11 as const,
      overallRating: ovrAvg,
      attackRating: avg(filled.filter((s) => s.line === 'FW')) ?? ovrAvg,
      midfieldRating: avg(filled.filter((s) => s.line === 'MF')) ?? ovrAvg,
      defenseRating: avg(filled.filter((s) => s.line === 'DF' || s.line === 'GK')) ?? ovrAvg,
      chemistryScore: chemistry.score,
      chemistryBonus: filled.length === 11 ? Math.round(100 * chemistryRatingOffset(chemistry.score) * .12) / 100 : 0,
      ...describeDraftChemistry(slots, activeEdges, chemistry),
    };
  }

  private async computeEligibilityMaps(
    session: DraftSession,
    cards: DraftCard[],
    signal?: AbortSignal
  ) {
    const draftedPids = session.slots.filter((s) => s.card !== null).map((s) => s.card!.player_id);
    const chemMap =
      draftedPids.length > 0
        ? await this.loadChemMapForPlayers(session.competition, draftedPids, signal)
        : new Map<string, Record<string, number>>();

    const eligibleSlotIndicesByCard: Record<string, number[]> = {};
    const previewChemistryByCard: Record<string, number> = {};

    for (const card of cards) {
      const alreadyDrafted = session.draftedPlayerIds.includes(card.player_id);
      if (alreadyDrafted) {
        eligibleSlotIndicesByCard[card.card_id] = [];
      } else {
        eligibleSlotIndicesByCard[card.card_id] = session.slots
          .filter((s) => s.card === null && playsRole(card, s))
          .map((s) => s.slotIndex);
      }

      let linkCount = 0;
      for (const s of session.slots) {
        if (!s.card) continue;
        const shared = chemMap.get(s.card.player_id)?.[card.player_id] ??
          chemMap.get(card.player_id)?.[s.card.player_id] ?? 0;
        if (shared > 0) {
          linkCount += 1;
        }
      }
      previewChemistryByCard[card.card_id] = linkCount;
    }

    return { eligibleSlotIndicesByCard, previewChemistryByCard };
  }

  async getBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
    const meta = await this.loadMeta(signal);
    return {
      competitions: [
        {
          competition: 'worldcup',
          name: 'FIFA World Cup',
          shortName: 'World Cup',
          tagline: 'Build a national XI from 1930–2026 & chase the 7-0 title.',
          perfectScoreTarget: COMPETITIONS_META.worldcup.perfectScore,
          formatSummary: 'Group Stage (3) → R16 → QF → SF → Final',
          editionsCount: meta.worldcup.stats.editionsCount,
          yearRange: meta.worldcup.stats.yearRange,
          draftEditions: meta.worldcup.editions,
          teamsCount: meta.worldcup.stats.teamsCount,
          squadsCount: meta.worldcup.stats.squadsCount,
          playersCount: meta.worldcup.stats.playersCount,
          cardsCount: meta.worldcup.stats.cardsCount,
          matchesCount: meta.worldcup.stats.matchesCount,
          iconicCodes: ['BRA', 'ARG', 'FRA', 'DEU'],
          albumCollected: this.collectedStickers.get('worldcup')?.size ?? 2,
          albumTotal: meta.worldcup.stats.teamsCount,
          lastRunSummary: 'Full Dataset Connected (537 Squads)',
        },
        {
          competition: 'ucl',
          name: 'UEFA Champions League',
          shortName: 'Champions League',
          tagline: 'Draft across 72 European Cup eras & survive 8 League matchdays.',
          perfectScoreTarget: COMPETITIONS_META.ucl.perfectScore,
          formatSummary: 'League Phase (8) → Knockouts (6) → Final',
          editionsCount: meta.ucl.stats.editionsCount,
          yearRange: meta.ucl.stats.yearRange,
          draftEditions: meta.ucl.editions,
          teamsCount: meta.ucl.stats.teamsCount,
          squadsCount: meta.ucl.stats.squadsCount,
          playersCount: meta.ucl.stats.playersCount,
          cardsCount: meta.ucl.stats.cardsCount,
          matchesCount: meta.ucl.stats.matchesCount,
          iconicCodes: ['RMA', 'MIL', 'BAY', 'LIV'],
          albumCollected: this.collectedStickers.get('ucl')?.size ?? 2,
          albumTotal: meta.ucl.stats.teamsCount,
          lastRunSummary: 'Full Dataset Connected (3,512 Squads)',
        },
      ],
      dailyChallenges: {
        worldcup: {
          challengeId: 'daily-wc-2026-12-06',
          competition: 'worldcup',
          dateUtc: '2026-12-06',
          title: 'Endless Finals',
          subtitle: 'Same deterministic roll sequence for every manager today.',
          bonusMission: 'Win a knockout match via penalty shootout',
          playedCount: 1316,
          closesAtUtc: '23:59 UTC',
          seed: '#WC-20261206',
          formation: '4-3-3',
          style: 'balanced',
          difficulty: 'classic',
          userStreak: 0,
        },
        ucl: {
          challengeId: 'daily-ucl-2026-12-06',
          competition: 'ucl',
          dateUtc: '2026-12-06',
          title: 'European Royalty',
          subtitle: 'Assemble an XI across iconic Champions League dynasties.',
          bonusMission: 'Finish League Phase in Top 8 with 3+ Chemistry Links',
          playedCount: 942,
          closesAtUtc: '23:59 UTC',
          seed: '#UCL-20261206',
          formation: '4-2-3-1',
          style: 'attacking',
          difficulty: 'classic',
          userStreak: 0,
        },
      },
      squadsBuiltToday: 18381,
      showcaseLineups: {
        ucl: {
          formation: '4-3-3',
          teamLabel: 'All-Time European Cup XI',
          cards: meta.ucl.showcase,
        },
        worldcup: {
          formation: '4-3-3',
          teamLabel: 'All-Time World Cup XI',
          cards: meta.worldcup.showcase,
        },
      },
    };
  }

  async createSession(req: CreateSessionRequest, signal?: AbortSignal): Promise<DraftSession> {
    const meta = await this.loadMeta(signal);
    const range = req.draftRange;
    if (range && (req.leagueId || req.mode === 'daily' || range.from > range.to ||
      ![range.from, range.to].every(year => meta[req.competition].editions.some(edition => edition.edition_year === year)))) {
      throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Choose available draft seasons in chronological order.' });
    }
    const aiOpponentRange = req.aiOpponentRange ?? undefined;
    if (aiOpponentRange && (aiOpponentRange.from > aiOpponentRange.to ||
      ![aiOpponentRange.from, aiOpponentRange.to].every(year => meta[req.competition].editions.some(edition => edition.edition_year === year)))) {
      throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Choose available AI opponent seasons in chronological order.' });
    }
    let freeSquads: DraftSquad[] | undefined;
    const shortlistIds = req.freeSquadIds ?? (req.manualSquadId ? [req.manualSquadId] : undefined);
    if (shortlistIds) {
      const all = await this.loadSquads(req.competition, signal);
      freeSquads = shortlistIds.flatMap(id => all.find(squad => squad.squad_id === id &&
        inDraftEditionRange(squad.edition_year, range)) ?? []);
      if (req.mode !== 'free' || !freeSquads.length || freeSquads.length > MAX_FREE_SQUADS ||
          freeSquads.length !== new Set(shortlistIds).size || freeSquads.length !== shortlistIds.length ||
          (req.manualSquadId && !shortlistIds.includes(req.manualSquadId))) {
        throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: `Choose 1 to ${MAX_FREE_SQUADS} distinct historical squads within the draft seasons.` });
      }
    }
    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const seed =
      req.seed ??
      `#${req.competition === 'ucl' ? 'UCL' : 'WC'}-${Math.random()
        .toString(36)
        .slice(2, 8)
        .toUpperCase()}`;

    const session: DraftSession = {
      sessionId,
      seed,
      competition: req.competition,
      mode: req.mode,
      formation: req.formation,
      style: req.style,
      playstyle: req.playstyle ?? PLAYSTYLES[req.style][0][0],
      teamName: req.teamName ?? 'My XI',
      simulationPreset: req.simulationPreset ?? 'realistic',
      setupLocked: false,
      manualSquadId: req.manualSquadId,
      difficulty: req.difficulty,
      editableTactics: req.editableTactics,
      draftRange: range,
      aiOpponentRange,
      status: 'pre_roll',
      draftedPlayerIds: [],
      slots: this.buildEmptySlots(req.formation),
      telemetry: await this.computePreviewTelemetry(req.competition, [], signal),
      currentDraw: null,
      featuredSquad: null,
      freeSquads,
      dailyChallengeId: req.dailyChallengeId,
      friendRoomCode: req.friendRoomCode,
      createdAt: new Date().toISOString(),
    };

    this.sessions.set(sessionId, session);
    this.rollCursors.set(sessionId, 0);

    const startingSquad = req.manualSquadId ?? freeSquads?.[0].squad_id;
    if (startingSquad && !req.deferFirstDraw) {
      return this.rollSquad(
        sessionId,
        { rerollKind: 'initial', manualSquadId: startingSquad },
        signal
      );
    }
    return structuredClone(session);
  }

  async resetDraft(id: string) {
    const draft = this.sessions.get(id);
    if (draft?.friendRoomCode || draft?.status === 'simulating' || draft?.status === 'completed') {
      throw new ApiClientError(409, { code: 'INVALID_STATE', message: 'Only an unplayed solo draft can be reset.' });
    }
    this.sessions.delete(id);
    this.rollCursors.delete(id);
    return { reset: true };
  }

  async updateSessionSetup(
    sessionId: string,
    req: UpdateSetupRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ApiClientError(404, {
        code: 'SESSION_NOT_FOUND',
        message: 'Draft session not found.',
      });
    }

    if (session.setupLocked) {
      throw new ApiClientError(409, { code: 'DRAFT_SETUP_LOCKED', message: 'Draft setup is locked.' });
    }

    if (req.formation && req.formation !== session.formation) {
      const nextSlots = this.buildEmptySlots(req.formation);
      const placedCards = session.slots.filter((s) => s.card !== null);
      for (const old of placedCards) {
        if (!old.card) continue;
        const target = nextSlots.find((ns) => ns.card === null && ns.line === old.card!.position);
        if (!target) {
          throw new ApiClientError(400, {
            code: 'INVALID_FORMATION',
            message: `Cannot switch to ${req.formation}: already drafted ${old.card.position} players exceed new formation slots.`,
          });
        }
        target.card = old.card;
        target.pickOrder = old.pickOrder;
      }
      session.formation = req.formation;
      session.slots = nextSlots;
    }

    if (req.style && req.style !== session.style) {
      session.style = req.style;
      session.playstyle = PLAYSTYLES[req.style][0][0];
    }
    if (req.playstyle) session.playstyle = req.playstyle;
    if (req.teamName) session.teamName = req.teamName;
    if (req.simulationPreset) session.simulationPreset = req.simulationPreset;
    if (req.difficulty) session.difficulty = req.difficulty;
    if (req.lockSetup) session.setupLocked = true;

    session.telemetry = await this.computePreviewTelemetry(session.competition, session.slots, signal);
    if (session.currentDraw) {
      const maps = await this.computeEligibilityMaps(session, session.currentDraw.cards, signal);
      session.currentDraw = {
        ...session.currentDraw,
        ...maps,
      };
    }

    return structuredClone(session);
  }

  private pickDeterministicIndex(seed: string, salt: number, length: number): number {
    if (length <= 1) return 0;
    const mixed = (hashSeedString(seed) ^ Math.imul(salt + 1, 2654435761)) >>> 0;
    return mixed % length;
  }

  async rollSquad(
    sessionId: string,
    req: RollSquadRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ApiClientError(404, {
        code: 'SESSION_NOT_FOUND',
        message: 'Draft session not found.',
      });
    }

    const allSquads = (await this.loadSquads(session.competition, signal))
      .filter(squad => inDraftEditionRange(squad.edition_year, session.draftRange));
    let chosenSquad: DraftSquad;
    let candidates: DraftSquad[] = [];
    let nextRerolls = session.currentDraw?.rerollsRemaining ?? 3;
    const nextRollNum = (session.currentDraw?.rollNumber ?? session.draftedPlayerIds.length) + 1;

    const initialSquad = !session.currentDraw ? session.manualSquadId ?? session.freeSquads?.[0]?.squad_id : undefined;
    const manualSquadId = req.manualSquadId ?? initialSquad;
    if (session.mode === 'free' && session.freeSquads?.length && req.rerollKind !== 'initial') {
      throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Choose a squad from your shortlist or use Random.' });
    }
    if (req.randomShortlistedSquad) {
      if (session.mode !== 'free' || req.rerollKind !== 'initial' || req.manualSquadId) {
        throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Choose Random or a shortlisted squad.' });
      }
      const shortlist = [...(session.freeSquads ?? [])];
      const open = session.slots.filter(slot => slot.card === null);
      let eligible: DraftSquad | undefined;
      while (shortlist.length && !eligible) {
        const [squad] = shortlist.splice(Math.floor(Math.random() * shortlist.length), 1);
        const cards = await this.loadCardsForSquad(squad, signal);
        if (cards.some(card => !session.draftedPlayerIds.includes(card.player_id) && open.some(slot => playsRole(card, slot)))) {
          eligible = squad;
        }
      }
      if (!eligible) {
        throw new ApiClientError(409, { code: 'INVALID_STATE', message: 'None of your shortlisted squads can fill the remaining positions.' });
      }
      chosenSquad = eligible;
      candidates = session.freeSquads ?? [];
    } else if (manualSquadId) {
      const selected = allSquads.find((s) => s.squad_id === manualSquadId);
      if (session.mode !== 'free' || !selected) {
        throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Choose a valid Free mode squad.' });
      }
      if (session.freeSquads?.length && !session.freeSquads.some(squad => squad.squad_id === manualSquadId)) {
        throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Choose a squad from your shortlist.' });
      }
      chosenSquad = selected;
    } else {
      if (req.rerollKind !== 'initial') {
        if (nextRerolls <= 0) {
          throw new ApiClientError(400, {
            code: 'NO_REROLLS_LEFT',
            message: 'No re-rolls remaining for this pick.',
          });
        }
        nextRerolls -= 1;
      } else {
        nextRerolls = 3;
      }

      const cursor = this.rollCursors.get(sessionId) ?? 0;
      const openLines = new Set(session.slots.filter((s) => s.card === null).map((s) => s.line));
      const eligiblePool = allSquads.filter((sq) => {
        if (sq.edition_status !== 'completed' && (session.mode === 'daily' || sq.edition_status !== 'in_progress')) return false;
        if (session.competition === 'ucl' && sq.stage_reached !== 'main') return false;
        if (sq.draft_cards < 11) return false;
        return (
          (openLines.has('GK') && sq.goalkeepers > 0) ||
          (openLines.has('DF') && sq.defenders > 0) ||
          (openLines.has('MF') && sq.midfielders > 0) ||
          (openLines.has('FW') && sq.forwards > 0)
        );
      });
      const pool = eligiblePool.length > 0 ? eligiblePool : allSquads;
      const isSeededMode = session.mode === 'daily' || session.mode === 'friends';

      if (req.rerollKind === 'another_edition' && session.currentDraw) {
        const editions = session.draftRange ? pool.filter(sq => sq.edition_year !== session.currentDraw!.squad.edition_year) : pool;
        if (!editions.length) throw new ApiClientError(409, {
          code: 'INVALID_STATE', message: 'No other edition is available in this draft.',
        });
        const sameTeam = editions.filter(
          (s) =>
            s.team_id === session.currentDraw!.squad.team_id &&
            s.squad_id !== session.currentDraw!.squad.squad_id
        );
        const subPool = sameTeam.length > 0 ? sameTeam : editions;
        const pickIdx = isSeededMode
          ? this.pickDeterministicIndex(session.seed, nextRollNum * 17, subPool.length)
          : Math.floor(Math.random() * subPool.length);
        chosenSquad = subPool[pickIdx];
        candidates = subPool;
      } else if (req.rerollKind === 'another_team' && session.currentDraw) {
        const previous = session.currentDraw.squad;
        const singleEdition = session.draftRange?.from === previous.edition_year && session.draftRange.to === previous.edition_year;
        const subPool = pool.filter(s => s.team_id !== previous.team_id && (singleEdition || s.edition_year !== previous.edition_year));
        if (!subPool.length) throw new ApiClientError(409, {
          code: 'INVALID_STATE', message: 'No different team and edition can fill your remaining positions.',
        });
        const pickIdx = isSeededMode
          ? this.pickDeterministicIndex(session.seed, nextRollNum * 31, subPool.length)
          : Math.floor(Math.random() * subPool.length);
        chosenSquad = subPool[pickIdx];
        candidates = subPool;
      } else {
        const pickIdx = isSeededMode
          ? this.pickDeterministicIndex(session.seed, cursor + nextRollNum * 7, pool.length)
          : Math.floor(Math.random() * pool.length);
        chosenSquad = pool[pickIdx];
        candidates = pool;
      }
      this.rollCursors.set(sessionId, cursor + 1);
    }

    const cards = await this.loadCardsForSquad(chosenSquad, signal);
    const maps = await this.computeEligibilityMaps(session, cards, signal);

    session.status = 'picking';
    session.setupLocked = true;
    if (!session.featuredSquad) {
      session.featuredSquad = chosenSquad;
    }
    session.currentDraw = {
      rollNumber: nextRollNum,
      rerollsRemaining: nextRerolls,
      squad: chosenSquad,
      cards,
      previewSquads: req.includePreview ? candidates.filter(squad => squad.squad_id !== chosenSquad.squad_id)
        .slice(0, 6).map(({ squad_id, team_name, team_code, country_code, edition }) => ({
          squad_id, team_name, team_code, country_code, edition,
        })) : undefined,
      ...maps,
    };
    if (session.mode === 'free') session.manualSquadId = chosenSquad.squad_id;
    session.status = 'picking';

    return structuredClone(session);
  }

  async draftPick(
    sessionId: string,
    req: DraftPickRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    const session = this.sessions.get(sessionId);
    if (!session || !session.currentDraw) {
      throw new ApiClientError(404, {
        code: 'SESSION_NOT_FOUND',
        message: 'No active roll to pick from.',
      });
    }

    const card = session.currentDraw.cards.find((c) => c.card_id === req.cardId);
    const slot = session.slots.find((s) => s.slotIndex === req.slotIndex);
    if (!card || !slot) {
      throw new ApiClientError(400, {
        code: 'INVALID_REQUEST',
        message: 'Invalid card or slot selection.',
      });
    }
    if (slot.card !== null || !playsRole(card, slot)) {
      throw new ApiClientError(400, {
        code: 'SLOT_INCOMPATIBLE',
        message: `${card.player_name} (${card.position}) cannot be placed into ${slot.role}.`,
      });
    }
    if (session.draftedPlayerIds.includes(card.player_id)) {
      throw new ApiClientError(400, {
        code: 'DUPLICATE_PLAYER_IDENTITY',
        message: `${card.player_name} is already in your starting XI.`,
      });
    }

    const pickOrder = session.draftedPlayerIds.length + 1;
    slot.card = card;
    slot.pickOrder = pickOrder;
    session.draftedPlayerIds.push(card.player_id);
    session.telemetry = await this.computePreviewTelemetry(session.competition, session.slots, signal);

    if (session.mode === 'free') session.manualSquadId = session.currentDraw.squad.squad_id;
    session.currentDraw = null;
    session.status = session.telemetry.filledCount >= 11 ? 'ready_to_simulate' : 'pre_roll';
    return structuredClone(session);
  }

  async swapSlots(
    sessionId: string,
    req: SwapSlotsRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ApiClientError(404, {
        code: 'SESSION_NOT_FOUND',
        message: 'Draft session not found.',
      });
    }
    const slotA = session.slots.find((s) => s.slotIndex === req.fromSlotIndex);
    const slotB = session.slots.find((s) => s.slotIndex === req.toSlotIndex);
    if (!slotA || !slotB) {
      throw new ApiClientError(400, { code: 'INVALID_REQUEST', message: 'Invalid slot index.' });
    }
    if (slotA === slotB) return structuredClone(session);
    if (session.status === 'simulating' || session.status === 'completed' || !canMovePlayer(slotA, slotB)) {
      throw new ApiClientError(400, {
        code: 'SLOT_INCOMPATIBLE',
        message: 'Each player involved must be able to play their destination role.',
      });
    }

    const tempCard = slotA.card;
    const tempOrder = slotA.pickOrder;
    slotA.card = slotB.card;
    slotA.pickOrder = slotB.pickOrder;
    slotB.card = tempCard;
    slotB.pickOrder = tempOrder;

    session.telemetry = await this.computePreviewTelemetry(session.competition, session.slots, signal);
    if (session.currentDraw) {
      Object.assign(session.currentDraw, await this.computeEligibilityMaps(session, session.currentDraw.cards, signal));
    }
    return structuredClone(session);
  }

  private async buildScriptedSnapshot(
    session: DraftSession,
    matchIndex: number,
    signal?: AbortSignal
  ): Promise<SimulationSnapshot> {
    const isUcl = session.competition === 'ucl';
    const allSquads = await this.loadSquads(session.competition, signal);
    const mainSquads = allSquads.filter(squad => inDraftEditionRange(squad.edition_year, session.aiOpponentRange) &&
      (!isUcl || squad.stage_reached === 'main') && (squad.edition_status === 'completed' ||
        (session.aiOpponentRange && squad.edition_status === 'in_progress')) &&
      (!session.aiOpponentRange || squad.team_id !== session.featuredSquad?.team_id));
    if (mainSquads.length === 0) {
      throw new ApiClientError(422, { code: 'OPPONENT_RANGE_TOO_SMALL', message: 'Choose a wider AI opponent range.' });
    }
    const opponents: DraftSquad[] = [];
    for (let k = 0; k < 24 && mainSquads.length > 0; k += 1) {
      const idx = this.pickDeterministicIndex(session.seed, 900 + k * 41, mainSquads.length);
      const cand = mainSquads[idx];
      if (
        !opponents.some((o) => o.squad_id === cand.squad_id) &&
        cand.squad_id !== session.featuredSquad?.squad_id
      ) {
        opponents.push(cand);
      }
    }
    if (opponents.length < 12) {
      for (const sq of mainSquads) {
        if (opponents.length >= 12) break;
        if (!opponents.some((o) => o.squad_id === sq.squad_id)) opponents.push(sq);
      }
    }

    const attackers = session.slots
      .filter((s) => s.card && (s.line === 'FW' || s.line === 'MF'))
      .map((s) => s.card!);
    const scorerA = attackers[0]?.player_name ?? 'Captain XI';
    const scorerB = attackers[1]?.player_name ?? 'Midfield Star';
    const scorerC = attackers[2]?.player_name ?? 'Wing Forward';

    const leagueCount = isUcl ? 8 : 3;
    const koCount = isUcl ? 7 : 4;
    const totalMatches = leagueCount + koCount;

    const scriptedScores: Array<[number, number]> = [
      [2, 0],
      [3, 0],
      [1, 1],
      [2, 0],
      [2, 2],
      [3, 1],
      [1, 0],
      [2, 1],
      [2, 0],
      [1, 0],
      [3, 1],
      [2, 1],
      [1, 1],
      [2, 0],
      [3, 1],
    ];

    const clampedIdx = Math.max(0, Math.min(matchIndex, totalMatches));
    const playedCount = Math.min(clampedIdx, totalMatches);

    let wins = 0;
    let draws = 0;
    let losses = 0;
    let gf = 0;
    let ga = 0;
    for (let i = 0; i < playedCount; i += 1) {
      const [ug, og] = scriptedScores[i % scriptedScores.length];
      gf += ug;
      ga += og;
      if (ug > og) wins += 1;
      else if (ug === og) draws += 1;
      else losses += 1;
    }

    const leaguePlayed = Math.min(playedCount, leagueCount);
    const standingsPool = opponents.slice(0, isUcl ? 11 : 3);

    type TableAccum = {
      played: number;
      won: number;
      drawn: number;
      lost: number;
      gf: number;
      ga: number;
    };
    const accum = new Map<string, TableAccum>();
    const ensureAccum = (id: string): TableAccum => {
      let entry = accum.get(id);
      if (!entry) {
        entry = { played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0 };
        accum.set(id, entry);
      }
      return entry;
    };
    const recordFixture = (homeId: string, awayId: string, hg: number, ag: number) => {
      const h = ensureAccum(homeId);
      const a = ensureAccum(awayId);
      h.played += 1;
      a.played += 1;
      h.gf += hg;
      h.ga += ag;
      a.gf += ag;
      a.ga += hg;
      if (hg > ag) {
        h.won += 1;
        a.lost += 1;
      } else if (hg < ag) {
        a.won += 1;
        h.lost += 1;
      } else {
        h.drawn += 1;
        a.drawn += 1;
      }
    };

    const participantIds = [session.sessionId, ...standingsPool.map((s) => s.squad_id)];
    let latestUserOpp = standingsPool[0] ?? opponents[0];
    let latestNeighborFixtures: FixtureSummary[] = [];

    for (let round = 0; round < leaguePlayed; round += 1) {
      const [ug, og] = scriptedScores[round % scriptedScores.length];
      const userOppSq = standingsPool[round % standingsPool.length] ?? opponents[0];
      if (round === leaguePlayed - 1) {
        latestUserOpp = userOppSq;
      }
      recordFixture(session.sessionId, userOppSq.squad_id, ug, og);

      const remaining = standingsPool.filter((s) => s.squad_id !== userOppSq.squad_id);
      const roundNeighbors: FixtureSummary[] = [];
      for (let p = 0; p + 1 < remaining.length; p += 2) {
        const teamA = remaining[p];
        const teamB = remaining[p + 1];
        const hg = (round + p + 1) % 3;
        const ag = (round + p) % 2 === 0 ? 1 : 0;
        recordFixture(teamA.squad_id, teamB.squad_id, hg, ag);
        roundNeighbors.push({
          matchId: `n_${round}_${p}`,
          homeTeamName: teamA.team_name,
          homeTeamCode: teamA.team_code,
          homeEdition: teamA.edition,
          homeCountryCode: teamA.country_code,
          awayTeamName: teamB.team_name,
          awayTeamCode: teamB.team_code,
          awayEdition: teamB.edition,
          awayCountryCode: teamB.country_code,
          homeGoals: hg,
          awayGoals: ag,
        });
      }
      if (round === leaguePlayed - 1) {
        latestNeighborFixtures = roundNeighbors.slice(0, 3);
      }
    }

    const opp =
      playedCount <= leagueCount
        ? latestUserOpp
        : opponents[(playedCount - 1 + opponents.length) % opponents.length];
    const [uGoals, oGoals] =
      playedCount > 0 ? scriptedScores[(playedCount - 1) % scriptedScores.length] : [0, 0];

    const events: MatchEventItem[] = [];
    if (uGoals >= 1) {
      events.push({
        id: `ev_${playedCount}_1`,
        minute: 14,
        type: 'goal',
        side: 'home',
        playerName: scorerA,
        assistPlayerName: scorerB,
      });
    }
    if (oGoals >= 1) {
      events.push({
        id: `ev_${playedCount}_2`,
        minute: 37,
        type: 'goal',
        side: 'away',
        playerName: `${opp.team_code} Forward`,
      });
    }
    if (uGoals >= 2) {
      events.push({
        id: `ev_${playedCount}_3`,
        minute: 58,
        type: 'goal',
        side: 'home',
        playerName: scorerB,
      });
    }
    if (oGoals >= 2) {
      events.push({
        id: `ev_${playedCount}_4`,
        minute: 69,
        type: 'goal',
        side: 'away',
        playerName: `${opp.team_code} Midfielder`,
      });
    }
    if (uGoals >= 3) {
      events.push({
        id: `ev_${playedCount}_5`,
        minute: 84,
        type: 'goal',
        side: 'home',
        playerName: scorerC,
      });
    }

    const allRows: StandingRow[] = participantIds
      .map((id, idx) => {
        const st = ensureAccum(id);
        const isUser = id === session.sessionId;
        const sq = standingsPool.find((s) => s.squad_id === id);
        return {
          rank: idx + 1,
          squadId: id,
          teamName: isUser ? 'YOUR TEAM' : (sq?.team_name ?? 'Club'),
          teamCode: isUser ? 'XI' : (sq?.team_code ?? 'CLB'),
          edition: isUser ? session.formation : (sq?.edition ?? '2024'),
          countryCode: isUser
            ? (session.featuredSquad?.country_code ?? 'FIFA')
            : (sq?.country_code ?? 'FIFA'),
          played: st.played,
          won: st.won,
          drawn: st.drawn,
          lost: st.lost,
          goalDifference: st.gf - st.ga,
          points: st.won * 3 + st.drawn,
          isUserTeam: isUser,
          zone: (idx < 7 ? 'direct_ko' : idx < 11 ? 'playoff' : 'eliminated') as StandingRow['zone'],
        };
      })
      .sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference);

    allRows.forEach((r, idx) => {
      r.rank = idx + 1;
    });

    const userAccum = ensureAccum(session.sessionId);
    const leaguePoints = userAccum.won * 3 + userAccum.drawn;
    const userRank = allRows.find((r) => r.isUserTeam)?.rank ?? 1;
    const sliceStart = Math.max(0, userRank - 4);
    const previewRows = allRows.slice(sliceStart, sliceStart + 8);

    const campaignSteps: CampaignStepNode[] = [];
    for (let i = 0; i < leagueCount; i += 1) {
      const [ug, og] = scriptedScores[i % scriptedScores.length];
      campaignSteps.push({
        index: i,
        phase: 'league',
        label: `MD ${i + 1}`,
        status:
          i < playedCount
            ? ug > og
              ? 'won'
              : ug === og
                ? 'drawn'
                : 'lost'
            : i === playedCount
              ? 'current'
              : 'pending',
      });
    }
    for (let j = 0; j < koCount; j += 1) {
      const globalIdx = leagueCount + j;
      const isFinal = j === koCount - 1;
      const [ug, og] = scriptedScores[globalIdx % scriptedScores.length];
      campaignSteps.push({
        index: globalIdx,
        phase: isFinal ? 'final' : 'knockout',
        label: isFinal ? 'Final' : `KO ${j + 1}`,
        status:
          globalIdx < playedCount
            ? ug > og
              ? 'won'
              : ug === og
                ? 'drawn'
                : 'lost'
            : globalIdx === playedCount
              ? 'current'
              : 'pending',
      });
    }

    const koTies: KnockoutTie[] = [
      {
        tieId: 'tie-r16',
        roundCode: 'R16',
        roundLabel: 'Round of 16',
        homeTeamName: 'YOUR TEAM',
        homeTeamCode: 'XI',
        homeEdition: session.formation,
        homeCountryCode: session.featuredSquad?.country_code ?? 'FIFA',
        awayTeamName: opponents[2]?.team_name ?? 'AC Milan',
        awayTeamCode: opponents[2]?.team_code ?? 'MIL',
        awayEdition: opponents[2]?.edition ?? '1988–89',
        awayCountryCode: opponents[2]?.country_code ?? 'ITA',
        scoreDisplay: playedCount > leagueCount ? '3–1' : 'vs',
        winnerSide: playedCount > leagueCount ? 'home' : undefined,
        isUserTie: true,
        status: playedCount > leagueCount ? 'completed' : 'upcoming',
      },
      {
        tieId: 'tie-qf',
        roundCode: 'QF',
        roundLabel: 'Quarter-finals',
        homeTeamName: 'YOUR TEAM',
        homeTeamCode: 'XI',
        homeEdition: session.formation,
        homeCountryCode: session.featuredSquad?.country_code ?? 'FIFA',
        awayTeamName: opponents[4]?.team_name ?? 'Bayern München',
        awayTeamCode: opponents[4]?.team_code ?? 'BAY',
        awayEdition: opponents[4]?.edition ?? '2019–20',
        awayCountryCode: opponents[4]?.country_code ?? 'GER',
        scoreDisplay: playedCount > leagueCount + 2 ? '2–1' : 'vs',
        winnerSide: playedCount > leagueCount + 2 ? 'home' : undefined,
        isUserTie: true,
        status: playedCount > leagueCount + 2 ? 'completed' : 'upcoming',
      },
      {
        tieId: 'tie-sf',
        roundCode: 'SF',
        roundLabel: 'Semi-finals',
        homeTeamName: 'YOUR TEAM',
        homeTeamCode: 'XI',
        homeEdition: session.formation,
        homeCountryCode: session.featuredSquad?.country_code ?? 'FIFA',
        awayTeamName: opponents[5]?.team_name ?? 'Real Madrid',
        awayTeamCode: opponents[5]?.team_code ?? 'RMA',
        awayEdition: opponents[5]?.edition ?? '2016–17',
        awayCountryCode: opponents[5]?.country_code ?? 'ESP',
        scoreDisplay: playedCount > leagueCount + 4 ? '2–0' : 'vs',
        winnerSide: playedCount > leagueCount + 4 ? 'home' : undefined,
        isUserTie: true,
        status: playedCount > leagueCount + 4 ? 'completed' : 'upcoming',
      },
      {
        tieId: 'tie-final',
        roundCode: 'FINAL',
        roundLabel: 'Final',
        homeTeamName: 'YOUR TEAM',
        homeTeamCode: 'XI',
        homeEdition: session.formation,
        homeCountryCode: session.featuredSquad?.country_code ?? 'FIFA',
        awayTeamName: opponents[1]?.team_name ?? 'Brazil',
        awayTeamCode: opponents[1]?.team_code ?? 'BRA',
        awayEdition: opponents[1]?.edition ?? '1970',
        awayCountryCode: opponents[1]?.country_code ?? 'BRA',
        scoreDisplay: playedCount >= totalMatches ? '3–1' : 'vs',
        winnerSide: playedCount >= totalMatches ? 'home' : undefined,
        isUserTie: true,
        status: playedCount >= totalMatches ? 'completed' : 'upcoming',
      },
    ];

    const showTransitionCard =
      playedCount === leagueCount && this.stageTransitionsShown.has(session.sessionId);

    const phase: SimulationSnapshot['phase'] =
      playedCount >= totalMatches
        ? 'completed'
        : showTransitionCard
          ? 'stage_transition'
          : playedCount > leagueCount
            ? 'knockout_stage'
            : 'league_phase';

    const stageLabel =
      playedCount <= leagueCount
        ? isUcl
          ? `LEAGUE PHASE · MATCHDAY ${Math.max(1, playedCount)}/${leagueCount}`
          : `GROUP STAGE · MATCHDAY ${Math.max(1, playedCount)}/${leagueCount}`
        : playedCount === totalMatches
          ? 'FINAL'
          : 'KNOCKOUT STAGE';

    return {
      sessionId: session.sessionId,
      competition: session.competition,
      phase,
      phaseTitle: stageLabel,
      currentMatchIndex: playedCount,
      totalPlannedMatches: totalMatches,
      record: {
        wins,
        draws,
        losses,
        goalsFor: gf,
        goalsAgainst: ga,
        points: leaguePoints,
      },
      perfectTargetWins: COMPETITIONS_META[session.competition].perfectScore,
      isPerfectAlive: draws === 0 && losses === 0,
      eliminationNote:
        draws > 0 || losses > 0
          ? `dropped points in matchday ${Math.min(3, playedCount)}`
          : undefined,
      standingsTitle: isUcl
        ? `LEAGUE PHASE · AFTER ROUND ${leaguePlayed}`
        : `GROUP A · AFTER ROUND ${leaguePlayed}`,
      standingsRows: previewRows,
      fullStandingsRows: allRows,
      knockoutBracket: koTies,
      currentMatch: {
        matchId: `match_${playedCount}`,
        stageId: playedCount <= leagueCount ? 'GROUP'
          : playedCount === totalMatches ? 'FINAL'
          : ['R16', 'QF', 'SF'][Math.floor((playedCount - leagueCount - 1) / (isUcl ? 2 : 1))],
        stageLabel,
        matchdayLabel:
          playedCount <= leagueCount ? `MATCHDAY ${Math.max(1, playedCount)}` : 'KNOCKOUT TIE',
        opponentTeamName: opp.team_name,
        opponentTeamCode: opp.team_code,
        opponentEdition: opp.edition,
        opponentCountryCode: opp.country_code,
        opponentOvr: 84,
        isHome: playedCount % 2 === 1,
        userGoals: uGoals,
        opponentGoals: oGoals,
        outcome: uGoals > oGoals ? 'W' : uGoals === oGoals ? 'D' : 'L',
        wentToExtraTime: playedCount > leagueCount && uGoals === oGoals,
        penalties:
          playedCount > leagueCount && uGoals === oGoals
            ? { userScore: 4, opponentScore: 3 }
            : undefined,
        events,
        neighborMatches: latestNeighborFixtures,
      },
      stageTransitionSummary:
        phase === 'stage_transition'
          ? {
              finishedStageTitle: isUcl ? 'FINISHED: LEAGUE PHASE' : 'FINISHED: GROUP STAGE',
              nextStageTitle: 'ADVANCING TO KNOCKOUT STAGE',
              qualified: true,
              seedRankLabel: `#${userRank} Seed`,
            }
          : undefined,
      campaignSteps,
    };
  }

  async startSimulation(sessionId: string, signal?: AbortSignal): Promise<SimulationSnapshot> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ApiClientError(404, { code: 'SESSION_NOT_FOUND', message: 'Session not found.' });
    }
    if (session.telemetry.filledCount < 11) {
      throw new ApiClientError(400, {
        code: 'SESSION_INCOMPLETE',
        message: 'Draft all 11 players before simulating.',
      });
    }
    const snap = await this.buildScriptedSnapshot(session, 1, signal);
    session.status = 'simulating';
    this.simulations.set(sessionId, snap);
    return structuredClone(snap);
  }

  async advanceSimulation(
    sessionId: string,
    action: SimulationAction,
    signal?: AbortSignal
  ): Promise<SimulationSnapshot> {
    const session = this.sessions.get(sessionId);
    const prev = this.simulations.get(sessionId);
    if (!session || !prev) {
      throw new ApiClientError(404, {
        code: 'SESSION_NOT_FOUND',
        message: 'Active simulation not found.',
      });
    }

    const leagueCount = session.competition === 'ucl' ? 8 : 3;
    let nextIndex = prev.currentMatchIndex;
    if (prev.phase === 'completed' || action === 'skip_match') return structuredClone(prev);
    if (action === 'skip_to_end') {
      nextIndex = prev.totalPlannedMatches;
    } else if (action === 'skip_round') {
      if (prev.phase === 'league_phase') {
        this.stageTransitionsShown.add(sessionId);
        nextIndex = leagueCount;
      } else {
        const legs = session.competition === 'ucl' ? 2 : 1;
        nextIndex = leagueCount + legs * Math.ceil((prev.currentMatchIndex - leagueCount) / legs) + 1;
      }
    } else if (action === 'continue_stage') {
      nextIndex = prev.currentMatchIndex + 1;
    } else if (
      prev.currentMatchIndex === leagueCount &&
      prev.phase === 'league_phase' &&
      !this.stageTransitionsShown.has(sessionId)
    ) {
      this.stageTransitionsShown.add(sessionId);
      nextIndex = leagueCount;
    } else {
      nextIndex = Math.min(prev.totalPlannedMatches, prev.currentMatchIndex + 1);
    }

    const nextSnap = await this.buildScriptedSnapshot(session, nextIndex, signal);
    if (nextSnap.phase === 'completed') {
      session.status = 'completed';
      if (session.featuredSquad) {
        this.collectedStickers.get(session.competition)?.set(session.featuredSquad.team_id, {
          stickerId: sessionId,
          bestOutcome: 'Champions',
          bestRecord: `${nextSnap.record.wins}-${nextSnap.record.draws}-${nextSnap.record.losses}`,
          latestEdition: session.featuredSquad.edition,
          latestSeed: session.seed,
        });
      }
    }
    this.simulations.set(sessionId, nextSnap);
    return structuredClone(nextSnap);
  }

  async getTournamentSticker(sessionId: string, signal?: AbortSignal): Promise<TournamentSticker> {
    const meta = await this.loadMeta(signal);
    const session = this.sessions.get(sessionId);
    const sim = this.simulations.get(sessionId);
    if (!session) {
      throw new ApiClientError(404, { code: 'SESSION_NOT_FOUND', message: 'Session not found.' });
    }

    const featured = session.featuredSquad ?? session.slots.find((s) => s.card)?.card;
    const lineup = session.slots
      .filter((s) => s.card !== null)
      .map((s, idx) => ({
        slotIndex: s.slotIndex,
        role: s.role,
        card: s.card!,
        tournamentGoals: s.line === 'FW' ? (idx % 3) + 1 : s.line === 'MF' ? idx % 2 : 0,
        tournamentAssists: s.line === 'MF' ? 2 : 0,
        matchRatingAvg: Number((7.2 + ((s.card!.ovr - 70) / 30) * 1.8).toFixed(1)),
        isGoldenHighlight: s.card!.ovr >= 88 || s.card!.awards.length > 0,
      }));

    const topScorer = [...lineup].sort((a, b) => b.tournamentGoals - a.tournamentGoals);

    return {
      stickerId: `stk_${sessionId}`,
      seed: session.seed,
      competition: session.competition,
      stickerNumber: this.collectedStickers.get(session.competition)?.size ?? 3,
      totalStickersInAlbum: meta[session.competition].stats.teamsCount,
      featuredTeamName: featured?.team_name ?? 'Featured XI',
      featuredTeamCode: featured?.team_code ?? 'FC32',
      featuredEdition: featured?.edition ?? '2026',
      featuredCountryCode:
        (featured && 'country_code' in featured ? featured.country_code : undefined) ?? 'FIFA',
      outcomeHeadline:
        sim?.phase === 'completed'
          ? 'TOURNAMENT CHAMPIONS'
          : `FINISHED · ${sim?.phaseTitle ?? 'PREVIEW'}`,
      isChampion: sim?.phase === 'completed',
      isPerfectRun: sim?.isPerfectAlive ?? false,
      wins: sim?.record.wins ?? 11,
      draws: sim?.record.draws ?? 2,
      losses: sim?.record.losses ?? 0,
      goalsFor: sim?.record.goalsFor ?? 29,
      goalsAgainst: sim?.record.goalsAgainst ?? 8,
      overallRating: session.telemetry.overallRating ?? 86,
      chemistryScore: session.telemetry.chemistryScore,
      points: (sim?.record.wins ?? 11) * 3 + (sim?.record.draws ?? 2),
      goldenBootLeader: {
        playerName: topScorer[0]?.card.player_name ?? 'Captain XI',
        goals: topScorer[0]?.tournamentGoals ?? 4,
      },
      goldenBootRunnersUp: topScorer.slice(1, 3).map((item) => ({
        playerName: item.card.player_name,
        goals: item.tournamentGoals,
      })),
      lineup,
      createdAt: new Date().toISOString(),
    };
  }

  async createFriendRoom(req: CreateFriendRoomRequest): Promise<FriendRoomResponse> {
    const code = `FC-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    return {
      roomCode: code,
      shareUrl: `${window.location.origin}/?room=${code}`,
      formation: '4-3-3',
      style: 'balanced',
      difficulty: 'classic',
      ...req,
      draftRange: req.draftRange ?? undefined,
      aiOpponentRange: req.aiOpponentRange ?? undefined,
    };
  }

  async getAlbum(competition: CompetitionCode, signal?: AbortSignal): Promise<AlbumResponse> {
    const [meta, squads] = await Promise.all([
      this.loadMeta(signal),
      this.loadSquads(competition, signal),
    ]);
    const collectedMap = this.collectedStickers.get(competition);
    const seenTeams = new Map<string, AlbumStickerEntry>();

    for (const sq of squads) {
      if (!seenTeams.has(sq.team_id)) {
        const entry = collectedMap?.get(sq.team_id);
        const isCollected = Boolean(entry);
        seenTeams.set(sq.team_id, {
          teamId: sq.team_id,
          teamName: sq.team_name,
          teamCode: sq.team_code,
          countryCode: sq.country_code,
          competition,
          collected: isCollected,
          startingSquadId: sq.squad_id,
          stickerId: entry?.stickerId,
          bestOutcome: entry?.bestOutcome,
          bestRecord: entry?.bestRecord,
          latestEdition: entry?.latestEdition,
          latestSeed: entry?.latestSeed,
        });
      }
    }

    const entries = [...seenTeams.values()].sort((a, b) => {
      if (a.collected !== b.collected) return a.collected ? -1 : 1;
      return a.teamName.localeCompare(b.teamName);
    });

    return {
      competition,
      collectedCount: entries.filter((e) => e.collected).length,
      totalCount: meta[competition].stats.teamsCount,
      entries,
    };
  }

  async getScorers(competition: ScorerCompetition, signal?: AbortSignal): Promise<ScorersResponse> {
    const players = new Map<string, ScorersResponse['items'][number]>();
    for (const session of this.sessions.values()) {
      if (session.status !== 'completed' || (competition !== 'all' && competition !== session.competition)) continue;
      const { lineup } = await this.getTournamentSticker(session.sessionId, signal);
      for (const line of lineup) {
        const { card } = line;
        const id = competition === 'all' && card.date_of_birth
          ? card.player_name.toLowerCase() + '|' + card.date_of_birth : session.competition + '|' + card.player_id;
        const entry = players.get(id) ?? { id, playerName: card.player_name, goals: 0, assists: 0, campaigns: 0 };
        entry.goals += line.tournamentGoals;
        entry.assists += line.tournamentAssists;
        entry.campaigns++;
        players.set(id, entry);
      }
    }
    return { items: [...players.values()].filter(entry => entry.goals > 0)
      .sort((a,b) => b.goals - a.goals || b.assists - a.assists || a.playerName.localeCompare(b.playerName)).slice(0,100) };
  }

  async queryArchiveSquads(
    query: ArchiveSquadsQuery,
    signal?: AbortSignal
  ): Promise<ArchiveSquadsResponse> {
    const [meta, allSquads] = await Promise.all([
      this.loadMeta(signal),
      this.loadSquads(query.competition, signal),
    ]);
    let items = allSquads.filter(squad => inDraftEditionRange(squad.edition_year, query.draftRange));
    if (query.playable) items = items.filter(squad => squad.draft_cards > 0);
    if (query.search) {
      const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ').trim();
      const words = normalize(query.search).split(' ');
      items = items.filter(squad => {
        const text = normalize([squad.team_name, squad.team_code, squad.edition].join(' '));
        return words.every(word => text.includes(word));
      });
    }
    if (query.editionYear) {
      items = items.filter((s) => s.edition_year === query.editionYear);
    }
    if (query.stage && query.stage !== 'all') {
      items = items.filter((s) => s.stage_reached === query.stage);
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 24;
    const start = (page - 1) * pageSize;
    return {
      items: items.slice(start, start + pageSize),
      total: items.length,
      page,
      pageSize,
      availableEditions: meta[query.competition].editions.filter(e => inDraftEditionRange(e.edition_year, query.draftRange)).map((e) => ({
        edition_year: e.edition_year,
        edition: e.edition,
      })),
    };
  }

  async getArchiveSquadDetail(
    squadId: string,
    signal?: AbortSignal
  ): Promise<ArchiveSquadDetailResponse> {
    const comp: CompetitionCode = squadId.startsWith('ucl/') ? 'ucl' : 'worldcup';
    const [meta, squads] = await Promise.all([this.loadMeta(signal), this.loadSquads(comp, signal)]);
    const squad = squads.find((s) => s.squad_id === squadId);
    if (!squad) {
      throw new ApiClientError(404, {
        code: 'SESSION_NOT_FOUND',
        message: `Squad ${squadId} not found in archive.`,
      });
    }
    const cards = await this.loadCardsForSquad(squad, signal);
    const compatibleFormations = meta[comp].formations
      .filter(
        (f) =>
          squad.goalkeepers >= f.goalkeepers &&
          squad.defenders >= f.defenders &&
          squad.midfielders >= f.midfielders &&
          squad.forwards >= f.forwards
      )
      .map((f) => f.formation);

    return { squad, cards, compatibleFormations };
  }

  async submitRatingDispute(req: SubmitDisputeRequest): Promise<SubmitDisputeResponse> {
    return {
      disputeId: `disp_${req.cardId.slice(-6)}_${Date.now()}`,
      status: 'queued',
      submittedAt: new Date().toISOString(),
    };
  }
}
