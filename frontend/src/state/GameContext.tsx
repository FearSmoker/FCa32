import { userFacingError } from '../api/userFacingError';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { gameApi } from '../api';
import { ApiClientError } from '../api/httpClient';
import { DEFAULT_PLAYBACK_SPEED, PLAYBACK_SPEEDS, type PlaybackSpeed } from '../config/playback';
import { campaignTacticsSettings, type AiLegTactics, type AiTacticsSource, type CampaignTacticsChoice, type DraftEditionRange } from '../config/draftOptions';
import { playbackFixtureKey, useLivePlayback, type LivePlaybackClock } from './playbackClock';
import { completedResultsExpiry, forgetRecentSession, readRecentSession, resumeWindowMs, saveRecentSession } from './recentSession';
import { isCupCompetition } from '../config/brand';
import { translate, type TranslationKey } from '../i18n/translations';
import type { BootstrapResponse, CreateSessionRequest, FriendRoomMode, FriendRoomResponse, PreMatchTactics, RollSquadRequest, RoomReadyRequest, SimulationAction, UpdateSetupRequest } from '../types/api';
import type {
  AlbumCatalogId,
  CompetitionCode,
  CompetitionTab,
  DifficultyMode,
  DraftCard,
  DraftSession,
  FormationId,
  GameMode,
  LanguageCode,
  LeagueChoice,
  SimulationSnapshot,
  SimulationPreset,
  TacticalStyle,
  TournamentSticker,
} from '../types/game';

export type AppView = 'home' | 'league-setup' | 'free' | 'draft' | 'simulation' | 'sticker' | 'scores' | 'album' | 'archive' | 'scorers' | 'ratings' | 'rating-review' | 'battle';

export type PlaybackMode = 'manual' | 'automatic';
type PublishedSimulation = { snapshot: SimulationSnapshot; sticker: TournamentSticker | null };
type RoomPlaybackSkips = { sessionId: string; matchIds: string[]; stageId?: string; rest?: boolean };
const RESULT_PAUSE_MS = 350;
const PLAYBACK_SPEED_KEY = 'fca32.playbackSpeed';
const DEFAULT_LEAGUE_CHOICE: LeagueChoice = { id: 'archive' };

interface GameContextValue {
  view: AppView;
  setView: (view: AppView) => void;
  openDraftArena: () => void;
  competition: CompetitionCode;
  competitionTab: CompetitionTab;
  setCompetitionTab: (tab: CompetitionTab) => void;
  catalogId: AlbumCatalogId;
  catalogRevision: number;
  selectCatalog: (catalog: AlbumCatalogId) => void;
  leagueChoice: LeagueChoice;
  setLeagueChoice: (choice: LeagueChoice) => void;
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  streamerMode: boolean;
  setStreamerMode: (enabled: boolean) => void;
  t: (key: TranslationKey) => string;

  bootstrap: BootstrapResponse | null;
  bootstrapLoading: boolean;
  session: DraftSession | null;
  draftForCompetition: DraftSession | null;
  simulation: SimulationSnapshot | null;
  sticker: TournamentSticker | null;

  busyAction: boolean;
  errorMessage: string | null;
  clearError: () => void;

  selectedPoolCardId: string | null;
  setSelectedPoolCardId: (cardId: string | null) => void;
  selectedPitchSlot: number | null;
  setSelectedPitchSlot: (slotIndex: number | null) => void;

  inspectedCard: DraftCard | null;
  setInspectedCard: (card: DraftCard | null) => void;
  disputeTargetCard: DraftCard | null;
  setDisputeTargetCard: (card: DraftCard | null) => void;

  howToPlayOpen: boolean;
  setHowToPlayOpen: (open: boolean) => void;
  friendsLobbyMode: FriendRoomMode | null;
  setFriendsLobbyMode: (mode: FriendRoomMode | null) => void;
  freeModeOpen: boolean;
  setFreeModeOpen: (open: boolean) => void;

  playbackMode: PlaybackMode;
  setPlaybackMode: (mode: PlaybackMode) => void;
  playbackSpeed: PlaybackSpeed;
  setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  livePlaybackClock: LivePlaybackClock | null;
  playbackFinished: boolean;
  sharedPlaybackFinished: boolean;
  skippingRoomPlayback: boolean;
  resumeRoomPlayback: () => void;

  startNewGame: (opts?: {
    competition?: CompetitionCode;
    mode?: GameMode;
    formation?: FormationId;
    style?: TacticalStyle;
    playstyle?: string;
    teamName?: string;
    difficulty?: DifficultyMode;
    seed?: string;
    dailyChallengeId?: string;
    friendRoomCode?: string;
    manualSquadId?: string;
    freeSquadIds?: string[];
    leagueId?: string;
    leagueEditionYear?: number;
    leagueClubId?: string;
    simulationPreset?: SimulationPreset;
    editableTactics?: boolean;
    aiLegTactics?: AiLegTactics;
    aiTacticsSource?: AiTacticsSource;
    draftRange?: DraftEditionRange | null;
    aiOpponentRange?: DraftEditionRange | null;
  }) => Promise<void>;
  draftSetupStep: 'difficulty' | 'tactics' | null;
  pendingCampaignSetup?: { competition: CompetitionCode; leagueId?: string; chooseRange: boolean };
  cancelDraftMode: () => void;
  chooseDraftMode: (mode: DifficultyMode) => Promise<void>;
  chooseTacticsPolicy: (choice: CampaignTacticsChoice, range?: DraftEditionRange | null, opponents?: DraftEditionRange | null) => Promise<void>;
  restartDraft: () => Promise<void>;
  resetDraft: () => Promise<void>;
  nextLeagueSeason: () => Promise<void>;
  playLeagueAgain: () => void;
  lockDraftSetup: (patch: Omit<UpdateSetupRequest, 'difficulty' | 'revision' | 'lockSetup'>) => Promise<void>;
  rollSquad: (request: Omit<RollSquadRequest, 'revision'>) => Promise<DraftSession | null>;
  placeCardInSlot: (cardId: string, slotIndex: number) => Promise<void>;
  swapPitchSlots: (fromSlotIndex: number, toSlotIndex: number) => Promise<void>;
  launchSimulation: () => Promise<void>;
  advanceSimulation: (action: SimulationAction, matchId?: string) => Promise<void>;
  submitPreMatchTactics: (request: PreMatchTactics) => Promise<void>;
  room: FriendRoomResponse | null;
  roomLineupMemberId: string | null;
  setRoomLineupMemberId: (memberId: string | null) => void;
  enterRoom: (room: FriendRoomResponse) => Promise<void>;
  leaveRoom: (dissolve?: boolean) => Promise<void>;
  markRoomReady: (setup: RoomReadyRequest) => Promise<void>;
  startRoomDraft: () => Promise<void>;
  chooseRoomSquads: (ids: string[]) => Promise<void>;
  refreshBootstrap: () => Promise<void>;
}

function getDraftSetupStep(options: Parameters<GameContextValue['startNewGame']>[0]): GameContextValue['draftSetupStep'] {
  if (!options) return null;
  if (!options.difficulty && !options.leagueClubId && !options.dailyChallengeId && !options.friendRoomCode) {
    return 'difficulty';
  }
  return options.editableTactics === undefined ? 'tactics' : null;
}

const GameContext = createContext<GameContextValue | null>(null);

export const GameProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [view, setView] = useState<AppView>(() => {
    if (location.pathname === '/battle') return 'battle';
    const community = new URLSearchParams(location.search).get('community');
    return community === 'review' ? 'rating-review' : community === 'ratings' ? 'ratings' : 'home';
  });
  const [competitionTab, setCompetitionTab] = useState<CompetitionTab>('worldcup');
  const competition = competitionTab === 'leagues' ? 'ucl' : competitionTab;
  const [leagueChoice, setLeagueChoice] = useState<LeagueChoice>(DEFAULT_LEAGUE_CHOICE);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const catalogId = competitionTab === 'leagues' ? leagueChoice.id as AlbumCatalogId : competitionTab;
  const selectCatalog = useCallback((catalog: AlbumCatalogId) => {
    if (isCupCompetition(catalog)) setCompetitionTab(catalog);
    else {
      setCompetitionTab('leagues');
      setLeagueChoice(choice => choice.id === catalog ? choice : { id: catalog });
    }
    setCatalogRevision(revision => revision + 1);
  }, []);
  const selectCompetitionTab = useCallback((tab: CompetitionTab) => {
    selectCatalog(tab === 'leagues' ? 'archive' : tab);
  }, [selectCatalog]);
  const [language, setLanguage] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem('fca32.lang') as LanguageCode | null;
      return saved ?? 'en';
    } catch {
      return 'en';
    }
  });
  const [streamerMode, setStreamerMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('fca32.streamerMode') === 'true';
    } catch {
      return false;
    }
  });

  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(true);
  const [session, setSession] = useState<DraftSession | null>(null);
  const draftForCompetition = session && (session.season ? 'leagues' : session.competition) === competitionTab ? session : null;
  const [simulation, setSimulation] = useState<SimulationSnapshot | null>(null);
  const [queuedSimulation, setQueuedSimulation] = useState<PublishedSimulation[]>([]);
  const [room, setRoom] = useState<FriendRoomResponse | null>(null);
  const [roomLineupMemberId, setRoomLineupMemberId] = useState<string | null>(null);
  const [sticker, setSticker] = useState<TournamentSticker | null>(null);
  const [resumeExpiresAt, setResumeExpiresAt] = useState<number | null>(null);
  const [pendingDraft, setPendingDraft] = useState<Parameters<GameContextValue['startNewGame']>[0]>(undefined);
  const activeSessionId = useRef<string | null>(null);
  const lastSnapshot = useRef<SimulationSnapshot | null>(null);
  const shownSnapshot = useRef<SimulationSnapshot | null>(null);
  const actionInFlight = useRef(false);
  const acceptRoom = useCallback((next: FriendRoomResponse) => {
    if (next.sessionId !== activeSessionId.current) return;
    setRoom(previous => {
      if (!previous || previous.sessionId !== next.sessionId) return next;
      const oldRevision = previous.roomRevision ?? 0, revision = next.roomRevision ?? 0;
      if (oldRevision > revision || (oldRevision === revision &&
          (previous.draftRevision ?? 0) > (next.draftRevision ?? 0))) return previous;
      return next;
    });
  }, []);

  const [busyAction, setBusyAction] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [selectedPoolCardId, setSelectedPoolCardId] = useState<string | null>(null);
  const [selectedPitchSlot, setSelectedPitchSlot] = useState<number | null>(null);

  const [inspectedCard, setInspectedCard] = useState<DraftCard | null>(null);
  const [disputeTargetCard, setDisputeTargetCard] = useState<DraftCard | null>(null);
  const [howToPlayOpen, setHowToPlayOpen] = useState(false);
  const [friendsLobbyMode, setFriendsLobbyMode] = useState<FriendRoomMode | null>(() =>
    new URLSearchParams(location.search).has('room') ? 'standard' : null);
  const [freeModeOpen, setFreeModeOpen] = useState(false);
  const resetChannel = useRef<BroadcastChannel | null>(null);

  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>('manual');
  const [roomPlaybackSkips, setRoomPlaybackSkips] = useState<RoomPlaybackSkips | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(() => {
    try {
      const saved = sessionStorage.getItem(PLAYBACK_SPEED_KEY);
      if (saved && Object.hasOwn(PLAYBACK_SPEEDS, saved)) return saved as PlaybackSpeed;
    } catch {
      // Playback still works when storage is unavailable.
    }
    return DEFAULT_PLAYBACK_SPEED;
  });
  const { clock: livePlaybackClock, finished: sharedPlaybackFinished, endAt } = useLivePlayback(simulation, playbackSpeed, view === 'simulation');
  const localSkips = simulation?.sessionId === roomPlaybackSkips?.sessionId ? roomPlaybackSkips : null;
  const stageId = simulation?.roundMatches?.[0]?.stageId;
  const skipRoundPlayback = Boolean(localSkips?.rest || (localSkips?.stageId && localSkips.stageId === stageId));
  const localSkippedMatches = skipRoundPlayback
    ? simulation?.roundMatches?.map(match => match.matchId) ?? [] : localSkips?.matchIds ?? [];
  const skippedCurrent = Boolean(simulation?.playbackMatchId && localSkippedMatches.includes(simulation.playbackMatchId));
  const playbackFinished = sharedPlaybackFinished || skippedCurrent;
  useEffect(() => {
    try { sessionStorage.setItem(PLAYBACK_SPEED_KEY, playbackSpeed); } catch { /* In-memory preference is still active. */ }
  }, [playbackSpeed]);

  const rememberSession = useCallback((id: string, expiresAt = Date.now() + resumeWindowMs) => {
    saveRecentSession(id, expiresAt);
    setResumeExpiresAt(expiresAt);
  }, []);

  const selectDraftCompetition = useCallback((draft: DraftSession) => {
    setCompetitionTab(draft.season ? 'leagues' : draft.competition);
    if (draft.season) setLeagueChoice({ id: draft.season.id, editionYear: draft.season.editionYear });
  }, []);

  const navigate = useCallback((next: AppView) => {
    if (next === 'battle' && location.pathname !== '/battle') history.replaceState(history.state, '', '/battle');
    else if (next !== 'battle' && location.pathname === '/battle') history.replaceState(history.state, '', '/');
    if (session && (next === 'draft' || next === 'simulation' || next === 'sticker')) {
      selectDraftCompetition(session);
      if (session.status !== 'completed') rememberSession(session.sessionId);
    }
    setView(next);
  }, [session, rememberSession, selectDraftCompetition]);

  const t = useCallback((key: TranslationKey) => translate(language, key), [language]);

  const handleSetLanguage = useCallback((lang: LanguageCode) => {
    setLanguage(lang);
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('fca32.lang', lang);
    } catch {
      // ignore
    }
  }, []);

  const handleSetStreamerMode = useCallback((enabled: boolean) => {
    setStreamerMode(enabled);
    try {
      localStorage.setItem('fca32.streamerMode', String(enabled));
    } catch {
      // ignore
    }
  }, []);

  const bootstrapRequest = useRef(0);
  const refreshBootstrap = useCallback(async () => {
    const request = ++bootstrapRequest.current;
    setBootstrapLoading(true);
    try {
      const data = await gameApi.getBootstrap();
      if (bootstrapRequest.current === request) setBootstrap(data);
    } catch (err) {
      if (bootstrapRequest.current === request) {
        setErrorMessage(userFacingError(err, 'Could not load the competitions. Please try again.'));
      }
    } finally {
      if (bootstrapRequest.current === request) setBootstrapLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  const runAction = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    if (actionInFlight.current) return null;
    actionInFlight.current = true;
    setBusyAction(true);
    setErrorMessage(null);
    try {
      return await fn();
    } catch (err) {
      setErrorMessage(userFacingError(err, 'That action could not be completed. Please try again.'));
      return null;
    } finally {
      actionInFlight.current = false;
      setBusyAction(false);
    }
  }, []);

  const openDraft = useCallback((created: DraftSession) => {
    activeSessionId.current = created.sessionId;
    lastSnapshot.current = null;
    shownSnapshot.current = null;
    selectDraftCompetition(created);
    setSession(created);
    rememberSession(created.sessionId);
    setRoom(null);
    setRoomLineupMemberId(null);
    setSimulation(null);
    setQueuedSimulation([]);
    setSticker(null);
    setSelectedPoolCardId(null);
    setSelectedPitchSlot(null);
    setView('draft');
  }, [rememberSession, selectDraftCompetition]);

  const startNewGame: GameContextValue['startNewGame'] = useCallback(
    async (opts = {}) => {
      const comp = opts.competition ?? competition;
      if (getDraftSetupStep(opts)) {
        setErrorMessage(null);
        setPendingDraft({ ...opts, competition: comp });
        return;
      }
      const req: CreateSessionRequest = {
        competition: comp,
        mode: opts.mode ?? 'standard',
        formation: opts.formation ?? '4-3-3',
        style: opts.style ?? 'balanced',
        playstyle: opts.playstyle,
        teamName: opts.teamName,
        difficulty: opts.difficulty ?? 'classic',
        seed: opts.seed,
        dailyChallengeId: opts.dailyChallengeId,
        friendRoomCode: opts.friendRoomCode,
        manualSquadId: opts.manualSquadId,
        freeSquadIds: opts.freeSquadIds,
        deferFirstDraw: opts.mode === 'free' ? true : undefined,
        leagueId: opts.leagueId,
        leagueEditionYear: opts.leagueEditionYear,
        leagueClubId: opts.leagueClubId,
        simulationPreset: opts.simulationPreset,
        editableTactics: opts.editableTactics,
        aiLegTactics: opts.aiLegTactics,
        aiTacticsSource: opts.aiTacticsSource,
        draftRange: opts.draftRange,
        aiOpponentRange: opts.aiOpponentRange,
      };
      const created = await runAction(() => gameApi.createSession(req));
      if (created) {
        setPendingDraft(undefined);
        openDraft(created);
      } else if (opts.mode === 'daily') {
        void refreshBootstrap();
      }
    },
    [competition, runAction, openDraft, refreshBootstrap]
  );
  const chooseDraftMode = async (difficulty: DifficultyMode) => {
    if (pendingDraft) await startNewGame({ ...pendingDraft, difficulty });
  };
  const chooseTacticsPolicy: GameContextValue['chooseTacticsPolicy'] = async (choice, range, opponents) => {
    if (pendingDraft) await startNewGame({ ...pendingDraft, ...campaignTacticsSettings(choice),
      draftRange: range === undefined ? pendingDraft.draftRange : range,
      aiOpponentRange: opponents === undefined ? pendingDraft.aiOpponentRange : opponents });
  };
  const nextLeagueSeason = useCallback(async () => {
    if (!session?.season || !gameApi.nextSeason) return;
    const next = await runAction(() => gameApi.nextSeason!(session.sessionId));
    if (next) openDraft(next);
  }, [session, runAction, openDraft]);

  const playLeagueAgain = () => {
    if (activeSessionId.current) forgetRecentSession(activeSessionId.current);
    activeSessionId.current = null;
    lastSnapshot.current = null;
    shownSnapshot.current = null;
    setResumeExpiresAt(null);
    setSession(null);
    setRoom(null);
    setRoomLineupMemberId(null);
    setSimulation(null);
    setQueuedSimulation([]);
    setSticker(null);
    setSelectedPoolCardId(null);
    setSelectedPitchSlot(null);
    setPendingDraft(undefined);
    setErrorMessage(null);
    setCompetitionTab('leagues');
    setLeagueChoice(DEFAULT_LEAGUE_CHOICE);
    setView(session?.mode === 'free' ? 'free' : 'league-setup');
  };

  const enterRoom = useCallback(async (joined: FriendRoomResponse) => {
    if (!joined.sessionId || !gameApi.getSession) return;
    const draft = await runAction(() => gameApi.getSession!(joined.sessionId!));
    if (!draft) return;
    activeSessionId.current = draft.sessionId;
    lastSnapshot.current = null;
    shownSnapshot.current = null;
    rememberSession(draft.sessionId);
    setSession(draft);
    setRoom(joined);
    setRoomLineupMemberId(null);
    selectDraftCompetition(draft);
    setSimulation(null);
    setQueuedSimulation([]);
    setSticker(null);
    setSelectedPoolCardId(null);
    setSelectedPitchSlot(null);
    setFriendsLobbyMode(null);
    setView('draft');
    const url = new URL(location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
    }
  }, [runAction, rememberSession, selectDraftCompetition]);

  const clearActiveSession = useCallback((id: string) => {
    if (activeSessionId.current !== id) return;
    forgetRecentSession(id);
    activeSessionId.current = null;
    lastSnapshot.current = null;
    shownSnapshot.current = null;
    setResumeExpiresAt(null);
    setSession(null);
    setRoom(null);
    setRoomLineupMemberId(null);
    setSimulation(null);
    setQueuedSimulation([]);
    setSticker(null);
    setSelectedPoolCardId(null);
    setSelectedPitchSlot(null);
    setInspectedCard(null);
    setDisputeTargetCard(null);
    setPendingDraft(undefined);
    setView('home');
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('fca32.draftReset');
    resetChannel.current = channel;
    channel.onmessage = event => {
      if (typeof event.data === 'string') clearActiveSession(event.data);
    };
    return () => {
      resetChannel.current = null;
      channel.close();
    };
  }, [clearActiveSession]);

  const resetDraft = useCallback(async () => {
    if (!session || session.friendRoomCode || !gameApi.resetDraft) return;
    const id = session.sessionId;
    const result = await runAction(async () => {
      try {
        return await gameApi.resetDraft!(id);
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 404) return { reset: true };
        throw error;
      }
    });
    if (result?.reset) {
      clearActiveSession(id);
      resetChannel.current?.postMessage(id);
    }
  }, [session, runAction, clearActiveSession]);

  const leaveRoom = useCallback(async (dissolve = false) => {
    const id = room?.sessionId;
    if (!room || !id || (dissolve && !room.host)) return;
    const action = dissolve ? gameApi.dissolveRoom : gameApi.leaveRoom;
    if (!action) return;
    const result = await runAction(() => action.call(gameApi, room.roomCode));
    if (result) clearActiveSession(id);
  }, [room, runAction, clearActiveSession]);

  const showSimulation = useCallback(({ snapshot: snap, sticker: result }: PublishedSimulation) => {
    const id = snap.sessionId;
    if (activeSessionId.current !== id) return;
    const shown = shownSnapshot.current;
    if (shown?.sessionId === id && shown.revision !== undefined && snap.revision !== undefined && shown.revision >= snap.revision) return;
    const expiresAt = result ? completedResultsExpiry(result.createdAt) : undefined;
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      clearActiveSession(id);
      return;
    }
    shownSnapshot.current = snap;
    rememberSession(id, expiresAt);
    setSimulation(snap);
    setSession(previous => previous?.sessionId === id
      ? { ...previous, status: result ? 'completed' : 'simulating' } : previous);
    if (result) {
      setSticker(result);
      setView('sticker');
      void refreshBootstrap();
    } else {
      setView('simulation');
    }
  }, [clearActiveSession, refreshBootstrap, rememberSession]);

  const acceptSnapshot = useCallback(async (snap: SimulationSnapshot, signal?: AbortSignal) => {
    const id = snap.sessionId;
    const isCurrent = () => !signal?.aborted && activeSessionId.current === id &&
      (lastSnapshot.current?.sessionId !== id || lastSnapshot.current.revision === undefined ||
        snap.revision === undefined || lastSnapshot.current.revision < snap.revision);
    if (!isCurrent()) return;
    const result = snap.phase === 'completed' ? await gameApi.getTournamentSticker(id, signal) : null;
    if (!isCurrent()) return;
    const previous = lastSnapshot.current;
    lastSnapshot.current = snap;
    const published = { snapshot: snap, sticker: result };
    const reset = (snap.playbackResetRevision ?? 0) > (previous?.playbackResetRevision ?? 0);
    if (snap.personalPlayback || snap.canControl !== false || previous?.sessionId !== id || reset) {
      setQueuedSimulation([]);
      showSimulation(published);
      return;
    }
    setQueuedSimulation(queue => {
      const last = queue.at(-1)?.snapshot;
      const sameFixture = last && playbackFixtureKey(last) && playbackFixtureKey(last) === playbackFixtureKey(snap);
      const samePreparation = snap.preMatch && last?.preMatch?.revision === snap.preMatch.revision;
      return sameFixture || samePreparation ? [...queue.slice(0, -1), published] : [...queue, published];
    });
  }, [showSimulation]);

  const nextPublished = queuedSimulation[0];
  useEffect(() => {
    if (view !== 'simulation' || !nextPublished || simulation?.sessionId !== nextPublished.snapshot.sessionId) return;
    const sameFixture = playbackFixtureKey(simulation) === playbackFixtureKey(nextPublished.snapshot);
    if (!sameFixture && !playbackFinished) return;
    const advance = () => {
      showSimulation(nextPublished);
      setQueuedSimulation(queue => queue[0] === nextPublished ? queue.slice(1) : queue);
    };
    const delay = sameFixture || skippedCurrent || endAt === undefined ? 0 : endAt + RESULT_PAUSE_MS - performance.now();
    if (delay <= 0) advance();
    else {
      const timer = window.setTimeout(advance, delay);
      return () => window.clearTimeout(timer);
    }
  }, [view, nextPublished, simulation, playbackFinished, skippedCurrent, endAt, showSimulation]);

  useEffect(() => {
    if (!gameApi.getSession) return;
    const saved = readRecentSession();
    const route = new URLSearchParams(location.search);
    if (!saved || route.has('room') || ['review', 'ratings'].includes(route.get('community') ?? '')) return;
    const controller = new AbortController();
    const { signal } = controller;
    void gameApi.getSession(saved.id, signal).then(async draft => {
      if (signal.aborted || activeSessionId.current) return;
      const snap = (draft.status === 'simulating' || draft.status === 'completed') && gameApi.getSimulation
        ? await gameApi.getSimulation(draft.sessionId, signal) : null;
      const result = snap?.phase === 'completed' ? await gameApi.getTournamentSticker(draft.sessionId, signal) : null;
      if (signal.aborted || activeSessionId.current || saved.expiresAt <= Date.now()) return;
      const current = readRecentSession();
      if (current?.id !== saved.id) return;
      const expiresAt = result ? completedResultsExpiry(result.createdAt) : current.expiresAt;
      if (expiresAt <= Date.now()) {
        forgetRecentSession(draft.sessionId, current.expiresAt);
        return;
      }
      activeSessionId.current = draft.sessionId;
      lastSnapshot.current = snap;
      shownSnapshot.current = snap;
      setSession(snap ? { ...draft, status: result ? 'completed' : 'simulating' } : draft);
      setSimulation(snap);
      setSticker(result);
      rememberSession(draft.sessionId, expiresAt);
    }).catch(error => {
      if (!signal.aborted && error instanceof ApiClientError && error.status === 404) {
        forgetRecentSession(saved.id, saved.expiresAt);
      }
    });
    return () => controller.abort();
  }, [rememberSession]);

  useEffect(() => {
    const id = session?.sessionId;
    if (!id || resumeExpiresAt === null || busyAction) return;
    const playing = view === 'draft' || view === 'simulation';
    const timer = window.setTimeout(() => {
      if (activeSessionId.current !== id) return;
      forgetRecentSession(id, resumeExpiresAt);
      // An open draft or match can continue. Its next game action renews the resume window.
      if (session.status !== 'completed' && playing) return;
      activeSessionId.current = null;
      lastSnapshot.current = null;
      shownSnapshot.current = null;
      setResumeExpiresAt(null);
      setSession(null);
      setSimulation(null);
      setQueuedSimulation([]);
      setSticker(null);
      setRoom(null);
      setRoomLineupMemberId(null);
      if (view === 'sticker' || view === 'scores' || playing) {
        setInspectedCard(null);
        setDisputeTargetCard(null);
        setView('home');
      }
    }, Math.max(0, resumeExpiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [session, resumeExpiresAt, busyAction, view]);

  const refreshDraft = useCallback(async (id: string, mutation: () => Promise<DraftSession>) => {
    const save = (draft: DraftSession) => {
      if (activeSessionId.current !== id) return null;
      setSession(previous => previous?.sessionId === id &&
        (previous.draftRevision ?? -1) <= (draft.draftRevision ?? Infinity) ? draft : previous);
      return draft;
    };
    try {
      const updated = save(await mutation());
      if (updated && updated.status !== 'completed') rememberSession(id);
      return updated;
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 409 && gameApi.getSession &&
          (error.payload.code === 'STALE_DRAFT' || error.payload.code === 'INVALID_STATE')) {
        const latest = await gameApi.getSession(id).catch(() => null);
        if (latest) save(latest);
      }
      throw error;
    }
  }, [rememberSession]);

  const markRoomReady = useCallback(async (setup: RoomReadyRequest) => {
    if (!room || !session || !gameApi.readyRoom) return;
    await runAction(() => refreshDraft(session.sessionId, async () => {
      const result = await gameApi.readyRoom!(room.roomCode, { ...setup, revision: session.draftRevision });
      acceptRoom(result.room);
      return result.draft;
    }));
  }, [room, session, runAction, refreshDraft, acceptRoom]);

  const startRoomDraft = useCallback(async () => {
    if (!room || !gameApi.startRoomDraft) return;
    const started = await runAction(() => gameApi.startRoomDraft!(room.roomCode));
    if (started) {
      acceptRoom(started);
      if (started.sessionId === activeSessionId.current) rememberSession(started.sessionId);
    }
  }, [room, runAction, acceptRoom, rememberSession]);

  const chooseRoomSquads = useCallback(async (ids: string[]) => {
    if (room?.mode !== 'free' || !session || !gameApi.chooseRoomSquads) return;
    await runAction(() => refreshDraft(session.sessionId, async () => {
      const result = await gameApi.chooseRoomSquads!(room.roomCode, ids, session.draftRevision);
      acceptRoom(result.room);
      return result.draft;
    }));
  }, [room, session, runAction, refreshDraft, acceptRoom]);

  const restartDraft = useCallback(async () => {
    if (!session) return;
    if (session.friendRoomCode) {
      if (!room || !gameApi.restartRoomDraft) return;
      const updated = await runAction(() => refreshDraft(session.sessionId, async () => {
        const result = await gameApi.restartRoomDraft!(room.roomCode);
        acceptRoom(result.room);
        return result.draft;
      }));
      if (updated) {
        setSelectedPoolCardId(null);
        setSelectedPitchSlot(null);
      }
      return;
    }
    await startNewGame({
      competition: session.competition,
      mode: session.mode,
      difficulty: session.difficulty,
      formation: session.formation,
      style: session.style,
      playstyle: session.playstyle,
      teamName: session.teamName,
      simulationPreset: session.simulationPreset,
      editableTactics: session.editableTactics ?? false,
      aiLegTactics: session.aiLegTactics,
      aiTacticsSource: session.aiTacticsSource,
      draftRange: session.draftRange,
      aiOpponentRange: session.aiOpponentRange,
      dailyChallengeId: session.dailyChallengeId,
      leagueId: session.season?.id,
      leagueEditionYear: session.season?.editionYear,
      manualSquadId: session.freeSquads?.length ? undefined : session.manualSquadId,
      freeSquadIds: session.freeSquads?.map(squad => squad.squad_id),
    });
  }, [session, room, startNewGame, runAction, refreshDraft, acceptRoom]);

  const lockDraftSetup: GameContextValue['lockDraftSetup'] = useCallback(
    async (patch) => {
      if (!session) return;
      await runAction(() => refreshDraft(session.sessionId, () => gameApi.updateSessionSetup(session.sessionId,
        { ...patch, lockSetup: true, revision: session.draftRevision })));
    },
    [session, runAction, refreshDraft]
  );

  const rollSquad: GameContextValue['rollSquad'] = useCallback(
    async (request) => {
      if (!session) return null;
      const updated = await runAction(() => refreshDraft(session.sessionId, () =>
        gameApi.rollSquad(session.sessionId, { ...request, revision: session.draftRevision })));
      if (updated) {
        setSelectedPoolCardId(null);
        if (!request.manualSquadId && !request.randomShortlistedSquad) setSelectedPitchSlot(null);
      }
      return updated;
    },
    [session, runAction, refreshDraft]
  );

  const placeCardInSlot: GameContextValue['placeCardInSlot'] = useCallback(
    async (cardId, slotIndex) => {
      if (!session) return;
      const updated = await runAction(() => refreshDraft(session.sessionId, () =>
        gameApi.draftPick(session.sessionId, { cardId, slotIndex, revision: session.draftRevision })));
      if (updated) {
        setSelectedPoolCardId(null);
        setSelectedPitchSlot(null);
      }
    },
    [session, runAction, refreshDraft]
  );

  const swapPitchSlots: GameContextValue['swapPitchSlots'] = useCallback(
    async (fromSlotIndex, toSlotIndex) => {
      if (!session) return;
      const updated = await runAction(() => refreshDraft(session.sessionId, () =>
        gameApi.swapSlots(session.sessionId, { fromSlotIndex, toSlotIndex, revision: session.draftRevision })));
      if (updated) {
        setSelectedPitchSlot(null);
      }
    },
    [session, runAction, refreshDraft]
  );

  const launchSimulation = useCallback(async () => {
    if (!session || (session.friendRoomCode && (room?.roomCode !== session.friendRoomCode || !room.host))) return;
    await runAction(async () => {
      try {
        await acceptSnapshot(await gameApi.startSimulation(session.sessionId, undefined, session.draftRevision));
      } catch (error) {
        if (error instanceof ApiClientError && error.payload.code === 'STALE_DRAFT') {
          await refreshDraft(session.sessionId, () => gameApi.getSession!(session.sessionId)).catch(() => null);
        }
        throw error;
      }
    });
  }, [session, room, runAction, acceptSnapshot, refreshDraft]);

  const advanceSimulation = useCallback(async (action: SimulationAction, matchId?: string) => {
    if (!session) return;
    if (session.friendRoomCode && simulation && !simulation.personalPlayback && action.startsWith('skip_')) {
      const { sessionId, roundMatches, playbackMatchId, season } = simulation;
      setRoomPlaybackSkips(previous => {
        const skips = previous?.sessionId === sessionId ? previous : { sessionId, matchIds: [] };
        const selected = matchId ?? playbackMatchId;
        if (action === 'skip_match' && selected) return { ...skips, matchIds: [...new Set([...skips.matchIds, selected])] };
        if (action === 'skip_round') return { ...skips, stageId: season ? undefined : roundMatches?.[0]?.stageId,
          matchIds: [...new Set([...skips.matchIds, ...(roundMatches?.map(match => match.matchId) ?? [])])] };
        return { ...skips, rest: true };
      });
      return;
    }
    await runAction(async () => {
      const snap = await gameApi.advanceSimulation(session.sessionId, action, undefined, simulation?.revision, matchId, playbackMode);
      await acceptSnapshot(snap);
    });
  }, [session, simulation, playbackMode, runAction, acceptSnapshot]);

  const submitPreMatchTactics = useCallback(async (request: PreMatchTactics) => {
    if (!session || !gameApi.submitPreMatchTactics) return;
    await runAction(async () => {
      await acceptSnapshot(await gameApi.submitPreMatchTactics!(session.sessionId, request));
    });
  }, [session, runAction, acceptSnapshot]);

  const sessionId = session?.sessionId;
  const draftRevision = session?.draftRevision;
  const roomCode = session?.friendRoomCode;
  const viewingRoom = (view === 'draft' && Boolean(draftForCompetition)) || view === 'simulation';
  const finished = simulation?.phase === 'completed' || queuedSimulation.at(-1)?.snapshot.phase === 'completed';
  useEffect(() => {
    if (!sessionId || !roomCode || !gameApi.getRoom || !gameApi.getSimulation) return;
    const controller = new AbortController();
    let timeout: number;
    async function poll() {
      let delay = 900;
      try {
        const current = await gameApi.getRoom!(roomCode!, controller.signal);
        if (controller.signal.aborted) return;
        acceptRoom(current);
        if ((current.draftRevision ?? 0) > (draftRevision ?? 0) && gameApi.getSession) {
          await refreshDraft(sessionId!, () => gameApi.getSession!(sessionId!, controller.signal));
        }
        if (viewingRoom && !finished && (current.status === 'simulating' || current.status === 'completed') &&
            (current.simulationRevision === undefined || current.simulationRevision > (lastSnapshot.current?.revision ?? -1))) {
          const snap = await gameApi.getSimulation!(sessionId!, controller.signal);
          await acceptSnapshot(snap, controller.signal);
        }
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 404 && !controller.signal.aborted &&
            activeSessionId.current === sessionId) {
          clearActiveSession(sessionId!);
          setErrorMessage('This room is closed or you are no longer a member.');
          controller.abort();
        } else if (error instanceof ApiClientError && error.status === 429) {
          delay = Math.max(1000, error.retryAfterMs);
        }
      }
      finally {
        if (!controller.signal.aborted) timeout = window.setTimeout(poll, delay);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [roomCode, sessionId, draftRevision, viewingRoom, finished, acceptSnapshot, refreshDraft, acceptRoom, clearActiveSession]);

  useEffect(() => {
    if (view !== 'simulation' || playbackMode !== 'automatic' || !simulation ||
        (!simulation.personalPlayback && simulation.canControl === false) || simulation.phase === 'completed' || busyAction) return;
    if (simulation.preMatch) {
      void advanceSimulation('kickoff_prepared');
      return;
    }
    if (playbackFixtureKey(simulation) && !livePlaybackClock) return;
    const delay = simulation.phase === 'stage_transition' ? Math.round(PLAYBACK_SPEEDS[playbackSpeed].durationMs / 7.5)
      : endAt !== undefined ? Math.max(0, endAt + RESULT_PAUSE_MS - performance.now())
      : simulation.revision !== undefined ? RESULT_PAUSE_MS : Math.round(PLAYBACK_SPEEDS[playbackSpeed].durationMs / 9);
    const timer = window.setTimeout(() => void advanceSimulation(
      simulation.phase === 'stage_transition' ? 'continue_stage' : 'next_match'), delay);
    return () => window.clearTimeout(timer);
  }, [view, playbackMode, playbackSpeed, simulation, busyAction, advanceSimulation, livePlaybackClock, endAt]);

  useEffect(() => {
    const prep = simulation?.preMatch;
    if (view === 'simulation' && playbackMode === 'automatic' && simulation?.canControl === false &&
        prep?.opponent && !prep.ready && !busyAction) void submitPreMatchTactics({ revision: prep.revision });
  }, [view, playbackMode, simulation, submitPreMatchTactics, busyAction]);

  return (
    <GameContext.Provider
      value={{
        view,
        setView: navigate,
        openDraftArena: () => draftForCompetition ? navigate('draft') : setView('draft'),
        competition,
        competitionTab,
        setCompetitionTab: selectCompetitionTab,
        catalogId,
        catalogRevision,
        selectCatalog,
        leagueChoice,
        setLeagueChoice,
        language,
        setLanguage: handleSetLanguage,
        streamerMode,
        setStreamerMode: handleSetStreamerMode,
        t,
        bootstrap,
        bootstrapLoading,
        session,
        draftForCompetition,
        simulation: simulation && localSkippedMatches.length ? { ...simulation,
          skippedMatchIds: [...new Set([...(simulation.skippedMatchIds ?? []), ...localSkippedMatches])] } : simulation,
        sticker,
        busyAction,
        errorMessage,
        clearError: () => setErrorMessage(null),
        selectedPoolCardId,
        setSelectedPoolCardId,
        selectedPitchSlot,
        setSelectedPitchSlot,
        inspectedCard,
        setInspectedCard,
        disputeTargetCard,
        setDisputeTargetCard,
        howToPlayOpen,
        setHowToPlayOpen,
        friendsLobbyMode,
        setFriendsLobbyMode,
        freeModeOpen,
        setFreeModeOpen,
        playbackMode,
        setPlaybackMode,
        playbackSpeed,
        setPlaybackSpeed,
        livePlaybackClock,
        playbackFinished,
        sharedPlaybackFinished,
        skippingRoomPlayback: Boolean(localSkips?.rest),
        resumeRoomPlayback: () => setRoomPlaybackSkips(null),
        startNewGame,
        restartDraft,
        resetDraft,
        draftSetupStep: getDraftSetupStep(pendingDraft),
        pendingCampaignSetup: pendingDraft?.competition ? {
          competition: pendingDraft.competition,
          leagueId: pendingDraft.leagueId,
          chooseRange: !pendingDraft.leagueId && pendingDraft.draftRange === undefined && pendingDraft.mode !== 'daily',
        } : undefined,
        cancelDraftMode: () => setPendingDraft(undefined),
        chooseDraftMode,
        chooseTacticsPolicy,
        nextLeagueSeason,
        playLeagueAgain,
        lockDraftSetup,
        rollSquad,
        placeCardInSlot,
        swapPitchSlots,
        launchSimulation,
        advanceSimulation,
        submitPreMatchTactics,
        room,
        roomLineupMemberId,
        setRoomLineupMemberId,
        enterRoom,
        leaveRoom,
        markRoomReady,
        startRoomDraft,
        chooseRoomSquads,
        refreshBootstrap,
      }}
    >
      {children}
    </GameContext.Provider>
  );
};

export function useGame() {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used inside GameProvider');
  return ctx;
}
