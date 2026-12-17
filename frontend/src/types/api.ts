import type { AiLegTactics, AiTacticsSource, DraftEditionRange } from '../config/draftOptions';
import type {
  ActiveSlotChemistryEdge,
  AlbumCatalogId,
  AlbumStickerEntry,
  CompetitionCode,
  CompetitionOverview,
  DailyChallengeInfo,
  DifficultyMode,
  DraftCard,
  DraftSession,
  DraftSquad,
  FormationId,
  GameMode,
  LeagueFormat,
  PitchCard,
  PitchSlotRole,
  SimulationSnapshot,
  SimulationPreset,
  TacticalStyle,
  TournamentStart,
  MatchReplay,
  TournamentSticker,
} from './game';

/**
 * Standard API Error shape expected from backend endpoints
 */
export interface ApiErrorPayload {
  code:
    | 'INVALID_REQUEST'
  | 'OPPONENT_RANGE_TOO_SMALL'
  | 'HISTORICAL_TACTICS_UNAVAILABLE'
    | 'SESSION_NOT_FOUND'
    | 'INVALID_FORMATION'
    | 'DUPLICATE_PLAYER_IDENTITY'
    | 'SLOT_INCOMPATIBLE'
    | 'NO_REROLLS_LEFT'
    | 'SESSION_INCOMPLETE'
    | 'NETWORK_ERROR'
    | 'SERVER_ERROR' | 'RATE_LIMITED' | 'ROOM_FULL' | 'ROOM_NOT_FOUND' | 'ROOM_PASSWORD'
    | 'UNAUTHORIZED' | 'HOST_ONLY' | 'INVALID_STATE' | 'SIMULATION_NOT_STARTED' | 'NOT_FOUND' | 'SQUAD_NOT_FOUND'
    | 'STALE_DRAFT' | 'TEAM_NAME_TAKEN' | 'PLAYBACK_IN_PROGRESS' | 'ROOM_LOCKED' | 'NOT_YOUR_TURN' | 'DRAFT_SETUP_LOCKED'
    | 'COMMUNITY_DISABLED' | 'COMMUNITY_UNAVAILABLE' | 'GUEST_LIMIT' | 'HANDLE_SET' | 'HANDLE_TAKEN'
    | 'LINK_EXPIRED' | 'MAIL_UNAVAILABLE' | 'REVIEW_CHANGED' | 'REVIEW_FORBIDDEN' | 'SIGN_IN_REQUIRED'
    | 'SIGN_IN_UNAVAILABLE' | 'STICKER_NOT_FOUND' | 'SUGGESTION_NOT_FOUND' | 'SUGGESTION_REVIEWED';
  message: string;
  details?: Record<string, unknown>;
}

interface ShowcaseLineup {
  squadId?: string;
  formation: FormationId;
  teamLabel: string;
  cards: Array<{
    slotIndex: number;
    role: PitchSlotRole;
    card: DraftCard;
  }>;
}

export interface BootstrapResponse {
  competitions: CompetitionOverview[];
  dailyChallenges: Partial<Record<CompetitionCode, DailyChallengeInfo>>;
  squadsBuiltToday: number;
  recentCups?: CupRecap[];
  leagues?: LeagueFormat[];
  showcaseLineups: Partial<Record<CompetitionCode, ShowcaseLineup>> & { leagues?: ShowcaseLineup };
}

export interface CupRecap {
  id: string;
  competition: CompetitionCode;
  start: TournamentStart;
  managers: number;
  matches: number;
  goals: number;
  completedAt: string;
}

export interface CreateSessionRequest {
  editableTactics?: boolean;
  aiLegTactics?: AiLegTactics;
  aiTacticsSource?: AiTacticsSource;
  draftRange?: DraftEditionRange | null;
  aiOpponentRange?: DraftEditionRange | null;
  competition: CompetitionCode;
  mode: GameMode;
  formation: FormationId;
  style: TacticalStyle;
  difficulty: DifficultyMode;
  seed?: string;
  teamName?: string;
  playstyle?: string;
  dailyChallengeId?: string;
  friendRoomCode?: string;
  /** Used in Free Mode when user picks a specific initial squad */
  manualSquadId?: string;
  freeSquadIds?: string[];
  deferFirstDraw?: boolean;
  leagueId?: string;
  leagueEditionYear?: number;
  leagueClubId?: string;
  simulationPreset?: SimulationPreset;
}

export interface UpdateSetupRequest {
  revision?: number;
  lockSetup?: boolean;
  teamName?: string;
  playstyle?: string;
  formation?: FormationId;
  style?: TacticalStyle;
  difficulty?: DifficultyMode;
  simulationPreset?: SimulationPreset;
}

export interface RollSquadRequest {
  revision?: number;
  /** Another team changes team and edition. Another edition prefers the current team. */
  rerollKind: 'initial' | 'another_team' | 'another_edition';
  /** Optional Free Mode manual selection */
  manualSquadId?: string;
  randomShortlistedSquad?: boolean;
  includePreview?: boolean;
}

export interface DraftPickRequest {
  revision?: number;
  cardId: string;
  slotIndex: number;
}

export interface SwapSlotsRequest {
  revision?: number;
  fromSlotIndex: number;
  toSlotIndex: number;
}

export type FriendRoomMode = 'standard' | 'free';
export type RoomPickSeconds = 0 | 20 | 30 | 45;

export interface CreateFriendRoomRequest {
  editableTactics?: boolean;
  aiLegTactics?: AiLegTactics;
  aiTacticsSource?: AiTacticsSource;
  draftRange?: DraftEditionRange | null;
  aiOpponentRange?: DraftEditionRange | null;
  mode?: FriendRoomMode;
  roomName?: string;
  password?: string;
  start?: TournamentStart;
  pickSeconds?: RoomPickSeconds;
  difficulty?: DifficultyMode;
  simulationPreset?: SimulationPreset;
  competition: CompetitionCode;
  leagueId?: string;
  leagueEditionYear?: number;
}

export type RoomReadyRequest = UpdateSetupRequest & { ready: boolean };

export interface FriendRoomMember {
  memberId: string;
  teamName: string;
  ready: boolean;
  host: boolean;
  filledCount?: number;
  draftRevision?: number;
  squadsSelected?: boolean;
}

export interface RoomLineupResponse {
  formation: FormationId;
  competition: CompetitionCode;
  ratingsHidden: boolean;
  slots: Array<{ slotIndex: number; card: PitchCard | null }>;
  activeEdges: ActiveSlotChemistryEdge[];
}

export interface FriendRoomResponse {
  editableTactics?: boolean;
  aiLegTactics?: AiLegTactics;
  aiTacticsSource?: AiTacticsSource;
  draftRange?: DraftEditionRange;
  aiOpponentRange?: DraftEditionRange;
  mode?: FriendRoomMode;
  roomRevision?: number;
  draftRevision?: number;
  simulationRevision?: number;
  roomName?: string;
  start?: TournamentStart;
  capacity?: number;
  sessionId?: string;
  host?: boolean;
  status?: 'lobby' | 'drafting' | 'draft_complete' | 'simulating' | 'completed';
  members?: FriendRoomMember[];
  roomCode: string;
  pickSeconds?: RoomPickSeconds;
  turnSessionId?: string;
  turnDeadline?: number;
  serverTime?: number;
  clockReference?: number;
  lastPick?: { sessionId: string; playerName: string; role: PitchSlotRole; isAuto: boolean };
  shareUrl: string;
  competition: CompetitionCode;
  season?: LeagueFormat;
  formation: FormationId;
  style: TacticalStyle;
  difficulty: DifficultyMode;
  simulationPreset?: SimulationPreset;
}

export interface JoinFriendRoomRequest { password?: string }
export type SimulationAction = 'next_match' | 'continue_stage' | 'skip_to_end' | 'skip_match' | 'skip_round' | 'kickoff_prepared';
export interface PreMatchTactics {
  revision: number;
  style?: TacticalStyle;
  playstyle?: string;
}
export interface HistoricalOutcomeCounts {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
}
export interface TacticsAnalysis {
  historical: { aggregate: HistoricalOutcomeCounts; profile?: HistoricalOutcomeCounts };
  odds: { win: number; draw: number; loss: number };
}
export interface PracticeRequest {
  action: 'kickoff' | 'resume' | 'reset';
  revision: number;
  style?: TacticalStyle;
  playstyle?: string;
  formation?: FormationId;
}
export type PracticeTactics = { formation: FormationId; style: TacticalStyle; playstyle: string };
export type PracticeResponse = {
  draftRevision: number;
  opponent: { name: string; edition: string };
  formations: FormationId[];
} & (
  { phase: 'scouting'; advice: Array<{formation: FormationId; mindset: TacticalStyle; playstyle: string; win: number}>;
    odds: {win: number; draw: number; loss: number} }
  | { phase: 'halftime' | 'complete'; match: MatchReplay; openingTactics?: PracticeTactics; halftimeMindset?: TacticalStyle; halftimePlaystyle?: string;
    halftimeFormation?: FormationId }
);

export interface SubmitDisputeRequest {
  evidenceUrl?: string;
  sessionId?: string;
  cardId: string;
  suggestedOvr?: number;
  reasonCategory: 'ovr_too_high' | 'ovr_too_low' | 'wrong_position' | 'missing_chemistry' | 'other';
  comment: string;
}

export interface SubmitDisputeResponse {
  disputeId: string;
  status: 'queued';
  submittedAt: string;
}

export interface ArchiveSquadsQuery {
  competition: CompetitionCode;
  catalogId?: string;
  search?: string;
  editionYear?: number;
  draftRange?: DraftEditionRange | null;
  playable?: boolean;
  stage?: 'all' | 'main' | 'finals' | 'qualifying';
  page?: number;
  pageSize?: number;
}

export type ScorerCompetition = AlbumCatalogId | 'all';

export interface ScorersResponse {
  items: Array<{ id: string; playerName: string; goals: number; assists: number; campaigns: number }>;
}

export interface ArchiveSquadsResponse {
  items: DraftSquad[];
  total: number;
  page: number;
  pageSize: number;
  availableEditions?: Array<{ edition_year: number; edition: string }>;
}

export interface ArchiveSquadDetailResponse {
  squad: DraftSquad;
  cards: DraftCard[];
  compatibleFormations: FormationId[];
  historicalClub?: { wins: number; draws: number; losses: number };
  tactics?: {
    manager: string | null;
    formation_counts: Record<string, number>;
    playstyles?: string[];
    formation_matches: number;
    shot_matches: number;
    shot_share: number | null;
    mindset: string;
    playstyle: string;
    evidence_type: string;
    source_url: string | null;
  } | null;
}

export interface AlbumResponse {
  competition: AlbumCatalogId;
  collectedCount: number;
  totalCount: number;
  entries: AlbumStickerEntry[];
}

/**
 * Frontend <-> Backend Client Contract.
 * All draft RNG, player rating/chemistry calculations, simulation math, and SQLite reads
 * live strictly behind this boundary on the backend.
 */
export interface GameApiClient {
  /** Initial home hub metadata, archive counts, daily challenges, and showcase XI */
  getBootstrap(signal?: AbortSignal): Promise<BootstrapResponse>;

  /** Create a new draft session */
  createSession(req: CreateSessionRequest, signal?: AbortSignal): Promise<DraftSession>;

  /** Save the pre-roll setup and optionally lock it for the draft */
  updateSessionSetup(
    sessionId: string,
    req: UpdateSetupRequest,
    signal?: AbortSignal
  ): Promise<DraftSession>;

  /** Roll or re-roll a squad (uses backend RNG/SQLite + reroll budget) */
  rollSquad(
    sessionId: string,
    req: RollSquadRequest,
    signal?: AbortSignal
  ): Promise<DraftSession>;

  /** Assign a drafted card to a pitch slot; backend updates chemistry & telemetry */
  draftPick(
    sessionId: string,
    req: DraftPickRequest,
    signal?: AbortSignal
  ): Promise<DraftSession>;

  /** Swap two already-filled compatible slots on the pitch */
  swapSlots(
    sessionId: string,
    req: SwapSlotsRequest,
    signal?: AbortSignal
  ): Promise<DraftSession>;

  /** Lock the 11-player squad and initialize tournament simulation */
  startSimulation(sessionId: string, signal?: AbortSignal, revision?: number): Promise<SimulationSnapshot>;

  /** Advance simulation by 1 matchday or continue past a stage transition */
  advanceSimulation(
    sessionId: string,
    action: SimulationAction,
    signal?: AbortSignal,
    revision?: number,
    matchId?: string,
    playbackMode?: 'manual' | 'automatic'
  ): Promise<SimulationSnapshot>;
  submitPreMatchTactics?(id: string, request: PreMatchTactics): Promise<SimulationSnapshot>;

  /** Fetch final Tournament Sticker report after simulation completes */
  getTournamentSticker(sessionId: string, signal?: AbortSignal): Promise<TournamentSticker>;

  /** Create a deterministic friend challenge lobby/seed */
  createFriendRoom(
    req: CreateFriendRoomRequest,
    signal?: AbortSignal
  ): Promise<FriendRoomResponse>;

  getSession?(id: string, signal?: AbortSignal): Promise<DraftSession>;
  getRoom?(code: string, signal?: AbortSignal): Promise<FriendRoomResponse>;
  getRoomLineup?(code: string, memberId: string, signal?: AbortSignal): Promise<RoomLineupResponse>;
  previewRoom?(code: string, signal?: AbortSignal): Promise<{ requiresPassword: boolean; mode?: FriendRoomMode }>;
  readyRoom?(code: string, req: RoomReadyRequest): Promise<{ room: FriendRoomResponse; draft: DraftSession }>;
  startRoomDraft?(code: string): Promise<FriendRoomResponse>;
  restartRoomDraft?(code: string): Promise<{ room: FriendRoomResponse; draft: DraftSession }>;
  chooseRoomSquads?(code: string, freeSquadIds: string[], revision: number | undefined): Promise<{ room: FriendRoomResponse; draft: DraftSession }>;
  resetDraft?(id: string): Promise<{ reset: boolean }>;
  joinRoom?(code: string, req: JoinFriendRoomRequest, signal?: AbortSignal): Promise<FriendRoomResponse>;
  leaveRoom?(code: string): Promise<{ left: boolean }>;
  dissolveRoom?(code: string): Promise<{ left: boolean }>;
  getSimulation?(id: string, signal?: AbortSignal): Promise<SimulationSnapshot>;
  getReplays?(id: string, signal?: AbortSignal): Promise<{ rounds: Array<{ label: string; matches: MatchReplay[] }> }>;
  getPractice?(id: string, signal?: AbortSignal): Promise<PracticeResponse>;
  getTacticsAnalysis?(id: string, tactics: PracticeTactics, signal?: AbortSignal): Promise<TacticsAnalysis>;
  practiceAction?(id: string, req: PracticeRequest): Promise<PracticeResponse>;
  nextSeason?(id: string): Promise<DraftSession>;

  /** Fetch Sticker Album progress */
  getAlbum(competition: AlbumCatalogId, signal?: AbortSignal): Promise<AlbumResponse>;
  getScorers(competition: ScorerCompetition, signal?: AbortSignal): Promise<ScorersResponse>;

  /** Browse/search squads in the dataset archive */
  queryArchiveSquads(
    query: ArchiveSquadsQuery,
    signal?: AbortSignal
  ): Promise<ArchiveSquadsResponse>;

  /** Fetch detailed roster & cards for a single historical squad */
  getArchiveSquadDetail(
    squadId: string,
    signal?: AbortSignal
  ): Promise<ArchiveSquadDetailResponse>;

  /** Submit a player card rating/position dispute */
  submitRatingDispute(
    req: SubmitDisputeRequest,
    signal?: AbortSignal
  ): Promise<SubmitDisputeResponse>;
}
