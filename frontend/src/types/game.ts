/**
 * Core Domain Types for FCa32
 * Aligned directly with UCL_Player_Dataset.sqlite & WorldCup_Player_Dataset.sqlite (schema_version 1.1)
 */

import type { AiLegTactics, AiTacticsSource, DraftEditionRange } from '../config/draftOptions';
import type { ChemistryBreakdown, PartialChemistryKind } from '../config/chemistry';

export type CompetitionCode = 'ucl' | 'worldcup' | 'euro' | 'copa';
export type CompetitionTab = CompetitionCode | 'leagues';
export type LeagueChoice = { id: string; editionYear?: number };
export type DomesticLeagueId = 'premier-league' | 'la-liga' | 'ligue-1' | 'bundesliga' | 'serie-a';
export type AlbumCatalogId = CompetitionCode | DomesticLeagueId | 'archive';

export type PositionLine = 'GK' | 'DF' | 'MF' | 'FW';

export type PitchSlotRole =
  | 'GK'
  | 'LB'
  | 'CB'
  | 'RB'
  | 'LWB'
  | 'RWB'
  | 'DM'
  | 'LM'
  | 'CM'
  | 'RM'
  | 'AM'
  | 'LW'
  | 'CF'
  | 'ST'
  | 'RW';

export type FormationId =
  | '4-3-3'
  | '4-4-2'
  | '4-2-3-1'
  | '4-2-4'
  | '3-5-2'
  | '5-3-2'
  | '4-5-1'
  | '3-4-3'
  | '4-1-4-1' | '4-3-1-2' | '4-2-2-2' | '5-4-1' | '3-4-2-1' | '3-3-1-3' | '4-3-2-1'
  | '1-3-3-3' | '2-3-2-3' | '2-3-5' | '3-2-1-4' | '3-2-2-3' | '3-2-4-1' | '3-2-5'
  | '3-4-1-2' | '3-5-1-1' | '4-1-2-1-2' | '4-1-3-2' | '4-4-1-1' | '4-6-0' | '5-2-3';

export type TacticalStyle = 'ultra_defensive' | 'defensive' | 'balanced' | 'attacking' | 'ultra_attacking';
export type TournamentStart = 'full' | 'KO_PO' | 'R32' | 'R16' | 'QF' | 'SF' | 'FINAL';

export type DifficultyMode = 'classic' | 'from_memory';

export type GameMode = 'standard' | 'daily' | 'free' | 'friends';
export type SimulationPreset = 'realistic' | 'skillful' | 'arcade' | 'mastermind';
export interface LeagueFormat {
  id: string;
  name: string;
  teamCount: number;
  legs: number;
  editionYear?: number;
  edition?: string;
  matches?: number;
  scheduledMatches?: number;
  goalsPerMatch?: number;
  drawRate?: number;
  champion?: string | null;
  historical?: boolean;
  inProgress?: boolean;
  snapshot?: { resultsThrough: string | null; lineupsThrough: string | null };
  clubsWithPlayerCards?: number;
  competitionName?: string;
  format?: string;
  pointsForWin?: number;
  rosterEvidence?: 'results' | 'rosters' | 'lineups';
  sourceUrls?: string[];
  fixtureDatesRecorded?: number;
  draftAvailable?: boolean;
  editions?: LeagueFormat[];
}

export type LanguageCode = 'en' | 'pt' | 'es' | 'fr' | 'it' | 'de' | 'pl' | 'tr';

export type ThemePreference = 'system' | 'light' | 'dark';

export type CardTimelineStatus =
  | 'no_recorded_appearance'
  | 'partial_timeline'
  | 'recorded_timeline';

export type DraftRosterStatus =
  | 'non_travelling_reserve'
  | 'archive_listed_role_unverified'
  | 'alternate_roster'
  | 'recorded_appearance'
  | 'transferred_out'
  | 'documented_roster';

/** Mirrors `game_formations` + frontend tactical pitch coordinates */
export interface FormationSlotSpec {
  slotIndex: number;
  role: PitchSlotRole;
  line: PositionLine;
  /** Percentage from left edge of pitch (0-100) */
  x: number;
  /** Percentage from top edge of pitch (0-100; 88 = GK, 16 = ST) */
  y: number;
}

export interface FormationConfig {
  formation: FormationId;
  goalkeepers: 1;
  defenders: number;
  midfielders: number;
  forwards: number;
  /** True when explicitly present in SQLite `game_formations` table */
  canonicalInDataset: boolean;
  slots: FormationSlotSpec[];
}

/** Mirrors `game_draft_squads` view */
export interface DraftSquad {
  competition: CompetitionCode | DomesticLeagueId;
  squad_id: string;
  edition_year: number;
  edition: string;
  edition_status: 'completed' | 'in_progress' | string;
  team_id: string;
  team_name: string;
  team_code: string;
  country_code: string;
  played_matches: number;
  roster_coverage: string;
  stage_reached: 'finals' | 'main' | 'qualifying' | string;
  documented_players: number;
  draft_cards: number;
  excluded_cards: number;
  goalkeepers: number;
  defenders: number;
  midfielders: number;
  forwards: number;
  cards_with_appearance: number;
  sides_with_partial_timelines: number;
}

/** Mirrors `game_draft_cards` view */
export interface DraftCard {
  positions?: PitchSlotRole[];
  position_basis?: string;
  position_evidence?: string;
  tier?: 'standard' | 'hero' | 'legend' | 'ultra_legend' | 'god';
  tier_min?: number;
  tier_max?: number;
  archive_ovr?: number;
  game_rating_basis?: string;
  game_rating_evidence?: string;
  historical_stat_coverage?: { appearances?: number; goals: number; assists: number; minutes: number; starts: number } | null;
  rating_provisional?: boolean;
  legend?: boolean;
  competition: CompetitionCode | DomesticLeagueId;
  squad_id: string;
  card_id: string;
  edition: string;
  edition_status: string;
  team_name: string;
  team_code: string;
  player_name: string;
  date_of_birth: string;
  nationality_code: string;
  edition_year: number;
  team_id: string;
  player_id: string;
  position: PositionLine;
  detailed_positions: string[];
  shirt_numbers: number[];
  club_at_tournament: string;
  appearances: number;
  starts: number;
  minutes_played: number;
  goals: number;
  recorded_assists: number;
  recorded_red_cards: number;
  awards: string[];
  ovr: number;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physicality: number;
  goalkeeping: number;
  rating_method: string;
  rating_source: string;
  rating_source_edition: number;
  rating_snapshot: string;
  estimated_attributes: string[];
  played_in_edition: boolean;
  ovr_is_modeled: boolean;
  card_timeline_status: CardTimelineStatus;
  position_is_estimated: boolean;
  historical_position: PositionLine | 'UNK';
  draft_roster_status: DraftRosterStatus;
}

/** Mirrors `game_chemistry` / `game_edition_chemistry` */
export interface ChemistryLink {
  player_a: string;
  player_b: string;
  shared_matches: number;
  same_match_appearances: number;
  overlap_unresolved_matches: number;
  same_edition?: boolean;
}

export interface ActiveSlotChemistryEdge {
  fromSlotIndex: number;
  toSlotIndex: number;
  fromPlayerId: string;
  toPlayerId: string;
  sharedMatches: number;
  tier: 'edition' | 'career' | PartialChemistryKind;
}

export type PitchCard = Pick<DraftCard, 'card_id' | 'player_name' | 'team_code' | 'edition' | 'shirt_numbers' | 'legend'> & { ovr?: number };

export interface DraftSlotAssignment {
  slotIndex: number;
  role: PitchSlotRole;
  line: PositionLine;
  card: DraftCard | null;
  pickOrder: number | null;
  /** True if placed out-of-natural-subrole (backend evaluation flag) */
  outOfRole?: boolean;
}

export interface SquadTelemetry {
  filledCount: number;
  totalSlots: 11;
  overallRating: number | null;
  attackRating: number | null;
  midfieldRating: number | null;
  defenseRating: number | null;
  chemistryScore: number;
  chemistryBonus: number;
  chemistryBreakdown?: ChemistryBreakdown;
  activeEdges: ActiveSlotChemistryEdge[];
}

export type SquadDrawPreview = Pick<DraftSquad, 'squad_id' | 'team_name' | 'team_code' | 'country_code' | 'edition'>;

export interface DrawnRollState {
  rollNumber: number;
  rerollsRemaining: number;
  squad: DraftSquad;
  previewSquads?: SquadDrawPreview[];
  cards: DraftCard[];
  /** Backend pre-computed slot compatibility keyed by card_id */
  eligibleSlotIndicesByCard: Record<string, number[]>;
  /** Backend pre-computed chemistry preview with already-drafted XI */
  previewChemistryByCard: Record<string, number>;
}

export interface DraftSession {
  editableTactics?: boolean;
  aiLegTactics?: AiLegTactics;
  aiTacticsSource?: AiTacticsSource;
  draftRange?: DraftEditionRange | null;
  aiOpponentRange?: DraftEditionRange;
  sessionId: string;
  draftRevision?: number;
  seed: string;
  seedNumber?: number;
  competition: CompetitionCode;
  mode: GameMode;
  formation: FormationId;
  style: TacticalStyle;
  playstyle?: string;
  teamName?: string;
  setupLocked?: boolean;
  manualSquadId?: string;
  difficulty: DifficultyMode;
  status: 'pre_roll' | 'picking' | 'ready_to_simulate' | 'simulating' | 'completed';
  /** In standard/daily mode, tracks identity uniqueness across all 11 picks */
  draftedPlayerIds: string[];
  slots: DraftSlotAssignment[];
  telemetry: SquadTelemetry;
  currentDraw: DrawnRollState | null;
  featuredSquad: DraftSquad | null;
  freeSquads?: DraftSquad[];
  simulationPreset?: SimulationPreset;
  season?: LeagueFormat;
  historicalClub?: boolean;
  startingFamiliarity?: number;
  dailyChallengeId?: string;
  friendRoomCode?: string;
  createdAt: string;
}

export type MatchOutcome = 'W' | 'D' | 'L';

export interface MatchEventItem {
  id: string;
  minute: number;
  extraMinute?: number;
  type: 'goal' | 'penalty_goal' | 'penalty_missed' | 'own_goal' | 'red_card' | 'yellow_card' | 'save' | 'shootout' | 'foul';
  side: 'home' | 'away';
  playerName: string;
  assistPlayerName?: string;
  cardId?: string;
  assistCardId?: string;
  secondYellow?: boolean;
  scored?: boolean;
}

export interface FixtureSummary {
  matchId: string;
  homeTeamName: string;
  homeTeamCode: string;
  homeEdition: string;
  homeCountryCode: string;
  awayTeamName: string;
  awayTeamCode: string;
  awayEdition: string;
  awayCountryCode: string;
  homeGoals: number;
  awayGoals: number;
  isUserHome?: boolean;
  isUserAway?: boolean;
}

export interface UserMatchResult {
  matchId: string;
  stageId: string;
  stageLabel: string;
  matchdayLabel: string;
  opponentTeamName: string;
  opponentTeamCode: string;
  opponentEdition: string;
  opponentCountryCode: string;
  opponentOvr: number;
  isHome: boolean;
  userGoals: number;
  opponentGoals: number;
  outcome: MatchOutcome;
  wentToExtraTime?: boolean;
  penalties?: {
    userScore: number;
    opponentScore: number;
  };
  /** For two-legged UCL knockouts */
  aggregateScore?: {
    userAggregate: number;
    opponentAggregate: number;
    leg: 1 | 2;
  };
  events: MatchEventItem[];
  neighborMatches: FixtureSummary[];
}

export interface StandingRow {
  rank: number;
  squadId: string;
  teamName: string;
  teamCode: string;
  edition: string;
  countryCode: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf?: number;
  goalDifference: number;
  points: number;
  group?: string;
  isUserTeam: boolean;
  zone?: 'direct_ko' | 'playoff' | 'eliminated';
}

export interface KnockoutTie {
  tieId: string;
  homeId?: string;
  awayId?: string;
  roundCode: 'KO_PO' | 'R32' | 'R16' | 'QF' | 'SF' | 'FINAL' | 'THIRD';
  roundLabel: string;
  homeTeamName: string;
  homeTeamCode: string;
  homeEdition: string;
  homeCountryCode: string;
  awayTeamName: string;
  awayTeamCode: string;
  awayEdition: string;
  awayCountryCode: string;
  scoreDisplay: string;
  winnerSide?: 'home' | 'away';
  isUserTie: boolean;
  status: 'upcoming' | 'completed';
}

export interface CampaignStepNode {
  index: number;
  phase: 'league' | 'knockout' | 'final';
  label: string;
  status: 'pending' | 'current' | 'won' | 'drawn' | 'lost';
}

export interface MatchReplay extends FixtureSummary {
  homeId?: string;
  awayId?: string;
  stageId: string;
  stageLabel: string;
  roundLabel: string;
  events: MatchEventItem[];
  duration: number;
  penalties?: { home: number; away: number };
  aggregate?: { home: number; away: number; leg?: number };
  metrics: { home: MatchMetrics; away: MatchMetrics };
  /** Cumulative samples indexed by completed match minute, starting at kick-off. */
  liveStats?: Array<[
    possessionHome: number, shotsHome: number, shotsAway: number, onTargetHome: number, onTargetAway: number,
    expectedGoalsHome: number, expectedGoalsAway: number,
  ]>;
  homeTactics?: { formation: FormationId; tacticsSource: string };
  awayTactics?: { formation: FormationId; tacticsSource: string };
  pitch?: { home: MatchPitchTeam; away: MatchPitchTeam; fouls: MatchEventItem[] };
}

export interface MatchPitchTeam {
  mindset?: TacticalStyle;
  lineup?: Array<{ id?: string; shirtNumber?: number; role: string; x: number; y: number }>;
}

export interface MatchMetrics {
  chances: number;
  shotsOnTarget: number;
  expectedGoals: number;
  possession: number;
  fit: number;
  chemistry: number;
  ovr: number;
  playstyle: string;
}

export interface SimulationSnapshot {
  activeMindset?: TacticalStyle;
  preMatch?: {
    revision: number;
    roundLabel: string;
    style: TacticalStyle;
    playstyle?: string;
    ready: boolean;
    readyCount: number;
    totalCount: number;
    opponent?: { name: string; teamCode: string; countryCode: string };
  };
  revision?: number;
  startedAt?: number;
  serverTime?: number;
  /** Local monotonic time corresponding to serverTime. Set by the HTTP client. */
  clockReference?: number;
  playbackResetRevision?: number;
  canControl?: boolean;
  personalPlayback?: boolean;
  roundMatches?: MatchReplay[];
  playbackIndex?: number;
  playbackCount?: number;
  playbackMatchId?: string;
  finishedPlaybackMatchIds?: string[];
  skippedMatchIds?: string[];
  championName?: string;
  season?: { id: string; name: string; editionYear?: number; edition?: string; matchesTogether: number };
  engineVersion?: number;
  simulationPreset?: SimulationPreset;
  sessionId: string;
  competition: CompetitionCode;
  phase: 'league_phase' | 'stage_transition' | 'knockout_stage' | 'completed';
  phaseTitle: string;
  currentMatchIndex: number;
  totalPlannedMatches: number;
  record: {
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    points: number;
  };
  perfectTargetWins: number;
  isPerfectAlive: boolean;
  eliminationNote?: string;
  standingsTitle: string;
  standingsRows: StandingRow[];
  fullStandingsRows: StandingRow[];
  knockoutBracket: KnockoutTie[];
  currentMatch: UserMatchResult | null;
  stageTransitionSummary?: {
    finishedStageTitle: string;
    nextStageTitle: string;
    qualified: boolean;
    seedRankLabel: string;
  };
  campaignSteps: CampaignStepNode[];
}

export interface StickerLineupCard {
  slotIndex: number;
  role: PitchSlotRole;
  card: DraftCard;
  tournamentGoals: number;
  tournamentAssists: number;
  matchRatingAvg: number;
  isGoldenHighlight: boolean;
}

export interface TournamentSticker {
  finishLabel?: string;
  stickerId: string;
  seed: string;
  seedNumber?: number;
  competition: CompetitionCode;
  leagueId?: string;
  leagueName?: string;
  season?: string;
  finalLeaguePosition?: number;
  stickerNumber: number;
  totalStickersInAlbum: number;
  featuredTeamName: string;
  featuredTeamCode: string;
  featuredEdition: string;
  featuredCountryCode: string;
  outcomeHeadline: string;
  isChampion: boolean;
  isPerfectRun: boolean;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  overallRating: number | null;
  chemistryScore: number;
  points: number;
  goldenBootLeader: {
    playerName: string;
    goals: number;
  };
  goldenBootRunnersUp: Array<{
    playerName: string;
    goals: number;
  }>;
  lineup: StickerLineupCard[];
  createdAt: string;
}

export interface AlbumStickerEntry {
  teamId: string;
  teamName: string;
  teamCode: string;
  countryCode: string;
  competition: AlbumCatalogId;
  collected: boolean;
  startingSquadId?: string;
  stickerId?: string;
  bestOutcome?: string;
  bestRecord?: string;
  latestEdition?: string;
  latestSeed?: string;
}

export interface DailyChallengeInfo {
  challengeId: string;
  competition: CompetitionCode;
  dateUtc: string;
  title: string;
  subtitle: string;
  bonusMission: string;
  playedCount: number;
  completedSessionId?: string;
  bonusAchieved?: boolean;
  closesAtUtc: string;
  seed: string;
  formation: FormationId;
  style: TacticalStyle;
  difficulty: DifficultyMode;
  userStreak?: number;
}

export interface CompetitionOverview {
  competition: CompetitionCode;
  name: string;
  shortName: string;
  tagline: string;
  perfectScoreTarget: number;
  formatSummary: string;
  editionsCount: number;
  yearRange: [number, number];
  draftEditions?: Array<{ edition_year: number; edition: string }>;
  teamsCount: number;
  squadsCount: number;
  playersCount: number;
  cardsCount: number;
  matchesCount: number;
  iconicCodes: string[];
  albumCollected: number;
  albumTotal: number;
  lastRunSummary?: string;
  hasActiveSession?: boolean;
}
