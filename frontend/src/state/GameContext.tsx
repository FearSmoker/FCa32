import { userFacingError } from '../api/userFacingError';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { gameApi } from '../api';
import { ApiClientError } from '../api/httpClient';
import { DEFAULT_PLAYBACK_SPEED, PLAYBACK_SPEEDS, type PlaybackSpeed } from '../config/playback';
import { playbackFixtureKey, useLivePlayback, type LivePlaybackClock } from './playbackClock';
import { forgetRecentSession, readRecentSession, resumeWindowMs, saveRecentSession } from './recentSession';
import { translate, type TranslationKey } from '../i18n/translations';
import type { BootstrapResponse, CreateSessionRequest, FriendRoomResponse, RoomReadyRequest, SimulationAction, UpdateSetupRequest } from '../types/api';
import type {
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

export type AppView = 'home' | 'league-setup' | 'free' | 'draft' | 'simulation' | 'sticker' | 'album' | 'archive' | 'scorers';

export type PlaybackMode = 'manual' | 'automatic';
type PublishedSimulation = { snapshot: SimulationSnapshot; sticker: TournamentSticker | null };
const RESULT_PAUSE_MS = 350;
const PLAYBACK_SPEED_KEY = 'fca32.playbackSpeed';
const DEFAULT_LEAGUE_CHOICE: LeagueChoice = { id: 'premier-league' };

interface GameContextValue {
  view: AppView;
  setView: (view: AppView) => void;
  competition: CompetitionCode;
  setCompetition: (comp: CompetitionCode) => void;
  competitionTab: CompetitionTab;
  setCompetitionTab: (tab: CompetitionTab) => void;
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
  friendsLobbyOpen: boolean;
  setFriendsLobbyOpen: (open: boolean) => void;
  freeModePickerOpen: boolean;
  setFreeModePickerOpen: (open: boolean) => void;

  playbackMode: PlaybackMode;
  setPlaybackMode: (mode: PlaybackMode) => void;
  playbackSpeed: PlaybackSpeed;
  setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  livePlaybackClock: LivePlaybackClock | null;
  playbackFinished: boolean;

  startNewGame: (opts?: {
    competition?: CompetitionCode;
    mode?: GameMode;
    formation?: FormationId;
    style?: TacticalStyle;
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
  }) => Promise<void>;
  choosingDraftMode: boolean;
  cancelDraftMode: () => void;
  chooseDraftMode: (mode: DifficultyMode) => Promise<void>;
  nextLeagueSeason: () => Promise<void>;
  playLeagueAgain: () => void;
  lockDraftSetup: (patch: Omit<UpdateSetupRequest, 'difficulty' | 'revision' | 'lockSetup'>) => Promise<void>;
  rollSquad: (
    rerollKind: 'initial' | 'another_team' | 'another_edition',
    manualSquadId?: string,
    includePreview?: boolean
  ) => Promise<DraftSession | null>;
  placeCardInSlot: (cardId: string, slotIndex: number) => Promise<void>;
  swapPitchSlots: (fromSlotIndex: number, toSlotIndex: number) => Promise<void>;
  launchSimulation: () => Promise<void>;
  advanceSimulation: (action: SimulationAction, matchId?: string) => Promise<void>;
  room: FriendRoomResponse | null;
  enterRoom: (room: FriendRoomResponse) => Promise<void>;
  leaveRoom: () => Promise<void>;
  markRoomReady: (setup: RoomReadyRequest) => Promise<void>;
  startRoomDraft: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
}

const GameContext = createContext<GameContextValue | null>(null);

export const GameProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [view, setView] = useState<AppView>('home');
  const [competitionTab, setCompetitionTab] = useState<CompetitionTab>('worldcup');
  const competition = competitionTab === 'leagues' ? 'ucl' : competitionTab;
  const [leagueChoice, setLeagueChoice] = useState<LeagueChoice>(DEFAULT_LEAGUE_CHOICE);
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
  const [simulation, setSimulation] = useState<SimulationSnapshot | null>(null);
  const [queuedSimulation, setQueuedSimulation] = useState<PublishedSimulation[]>([]);
  const [room, setRoom] = useState<FriendRoomResponse | null>(null);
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
  const [friendsLobbyOpen, setFriendsLobbyOpen] = useState(() => new URLSearchParams(location.search).has('room'));
  const [freeModePickerOpen, setFreeModePickerOpen] = useState(false);

  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>('manual');
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(() => {
    try {
      const saved = sessionStorage.getItem(PLAYBACK_SPEED_KEY);
      if (saved && Object.hasOwn(PLAYBACK_SPEEDS, saved)) return saved as PlaybackSpeed;
    } catch {
      // Playback still works when storage is unavailable.
    }
    return DEFAULT_PLAYBACK_SPEED;
  });
  const { clock: livePlaybackClock, finished: playbackFinished, endAt } = useLivePlayback(simulation, playbackSpeed, view === 'simulation');
  useEffect(() => {
    try { sessionStorage.setItem(PLAYBACK_SPEED_KEY, playbackSpeed); } catch { /* In-memory preference is still active. */ }
  }, [playbackSpeed]);

  const rememberSession = useCallback((id: string) => {
    const expiresAt = Date.now() + resumeWindowMs;
    saveRecentSession(id, expiresAt);
    setResumeExpiresAt(expiresAt);
  }, []);

  const selectDraftCompetition = useCallback((draft: DraftSession) => {
    setCompetitionTab(draft.season ? 'leagues' : draft.competition);
    if (draft.season) setLeagueChoice({ id: draft.season.id, editionYear: draft.season.editionYear });
  }, []);

  const navigate = useCallback((next: AppView) => {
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

  const refreshBootstrap = useCallback(async () => {
    setBootstrapLoading(true);
    try {
      const data = await gameApi.getBootstrap();
      setBootstrap(data);
    } catch (err) {
      setErrorMessage(userFacingError(err, 'Could not load the competitions. Please try again.'));
    } finally {
      setBootstrapLoading(false);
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
      if (!opts.difficulty && !opts.leagueClubId && !opts.dailyChallengeId && !opts.friendRoomCode) {
        setPendingDraft({ ...opts, competition: comp });
        return;
      }
      const req: CreateSessionRequest = {
        competition: comp,
        mode: opts.mode ?? 'standard',
        formation: opts.formation ?? '4-3-3',
        style: opts.style ?? 'balanced',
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
      };
      const created = await runAction(() => gameApi.createSession(req));
      if (created) {
        setPendingDraft(undefined);
        openDraft(created);
      }
    },
    [competition, runAction, openDraft]
  );
  const chooseDraftMode = async (difficulty: DifficultyMode) => {
    if (pendingDraft) await startNewGame({ ...pendingDraft, difficulty });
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
    selectDraftCompetition(draft);
    setSimulation(null);
    setQueuedSimulation([]);
    setSticker(null);
    setSelectedPoolCardId(null);
    setSelectedPitchSlot(null);
    setFriendsLobbyOpen(false);
    setView('draft');
    const url = new URL(location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
    }
  }, [runAction, rememberSession, selectDraftCompetition]);

  const leaveRoom = useCallback(async () => {
    if (!room || !gameApi.leaveRoom) return;
    const result = await runAction(() => gameApi.leaveRoom!(room.roomCode));
    if (result) {
      if (activeSessionId.current) forgetRecentSession(activeSessionId.current);
      activeSessionId.current = null;
      lastSnapshot.current = null;
      shownSnapshot.current = null;
      setResumeExpiresAt(null);
      setSession(null);
      setRoom(null);
      setSimulation(null);
      setQueuedSimulation([]);
      setView('home');
    }
  }, [room, runAction]);

  const showSimulation = useCallback(({ snapshot: snap, sticker: result }: PublishedSimulation) => {
    const id = snap.sessionId;
    if (activeSessionId.current !== id) return;
    const shown = shownSnapshot.current;
    if (shown?.sessionId === id && shown.revision !== undefined && snap.revision !== undefined && shown.revision >= snap.revision) return;
    shownSnapshot.current = snap;
    rememberSession(id);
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
  }, [refreshBootstrap, rememberSession]);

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
    if (snap.canControl !== false || previous?.sessionId !== id || reset) {
      setQueuedSimulation([]);
      showSimulation(published);
      return;
    }
    setQueuedSimulation(queue => {
      const last = queue.at(-1)?.snapshot;
      const sameFixture = last && playbackFixtureKey(last) && playbackFixtureKey(last) === playbackFixtureKey(snap);
      return sameFixture ? [...queue.slice(0, -1), published] : [...queue, published];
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
    const delay = sameFixture || endAt === undefined ? 0 : endAt + RESULT_PAUSE_MS - performance.now();
    if (delay <= 0) advance();
    else {
      const timer = window.setTimeout(advance, delay);
      return () => window.clearTimeout(timer);
    }
  }, [view, nextPublished, simulation, playbackFinished, endAt, showSimulation]);

  useEffect(() => {
    if (!gameApi.getSession) return;
    const saved = readRecentSession();
    if (!saved || new URLSearchParams(location.search).has('room')) return;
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
      activeSessionId.current = draft.sessionId;
      lastSnapshot.current = snap;
      shownSnapshot.current = snap;
      setSession(snap ? { ...draft, status: result ? 'completed' : 'simulating' } : draft);
      setSimulation(snap);
      setSticker(result);
      setResumeExpiresAt(current.expiresAt);
    }).catch(error => {
      if (!signal.aborted && error instanceof ApiClientError && error.status === 404) {
        forgetRecentSession(saved.id, saved.expiresAt);
      }
    });
    return () => controller.abort();
  }, []);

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
      if (view === 'sticker' || playing) {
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

  const lockDraftSetup: GameContextValue['lockDraftSetup'] = useCallback(
    async (patch) => {
      if (!session) return;
      await runAction(() => refreshDraft(session.sessionId, () => gameApi.updateSessionSetup(session.sessionId,
        { ...patch, lockSetup: true, revision: session.draftRevision })));
    },
    [session, runAction, refreshDraft]
  );

  const rollSquad: GameContextValue['rollSquad'] = useCallback(
    async (rerollKind, manualSquadId, includePreview) => {
      if (!session) return null;
      const updated = await runAction(() => refreshDraft(session.sessionId, () =>
        gameApi.rollSquad(session.sessionId, { rerollKind, manualSquadId, includePreview, revision: session.draftRevision })));
      if (updated) {
        setSelectedPoolCardId(null);
        if (!manualSquadId) setSelectedPitchSlot(null);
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
    if (!session) return;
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
  }, [session, runAction, acceptSnapshot, refreshDraft]);

  const advanceSimulation = useCallback(async (action: SimulationAction, matchId?: string) => {
    if (!session) return;
    await runAction(async () => {
      const snap = await gameApi.advanceSimulation(session.sessionId, action, undefined, simulation?.revision, matchId);
      await acceptSnapshot(snap);
    });
  }, [session, simulation?.revision, runAction, acceptSnapshot]);

  const sessionId = session?.sessionId;
  const draftRevision = session?.draftRevision;
  const roomCode = session?.friendRoomCode;
  const viewingRoom = view === 'draft' || view === 'simulation';
  const finished = simulation?.phase === 'completed' || queuedSimulation.at(-1)?.snapshot.phase === 'completed';
  useEffect(() => {
    if (!sessionId || !roomCode || !viewingRoom || finished || !gameApi.getRoom || !gameApi.getSimulation) return;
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
        if ((current.status === 'simulating' || current.status === 'completed') &&
            (current.simulationRevision === undefined || current.simulationRevision > (lastSnapshot.current?.revision ?? -1))) {
          const snap = await gameApi.getSimulation!(sessionId!, controller.signal);
          await acceptSnapshot(snap, controller.signal);
        }
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 429) delay = Math.max(1000, error.retryAfterMs);
      }
      finally {
        if (!controller.signal.aborted) timeout = window.setTimeout(poll, delay);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [roomCode, sessionId, draftRevision, viewingRoom, finished, acceptSnapshot, refreshDraft, acceptRoom]);

  useEffect(() => {
    if (view !== 'simulation' || playbackMode !== 'automatic' || !simulation ||
        simulation.canControl === false || simulation.phase === 'completed' || busyAction) return;
    if (playbackFixtureKey(simulation) && !livePlaybackClock) return;
    const delay = simulation.phase === 'stage_transition' ? Math.round(PLAYBACK_SPEEDS[playbackSpeed].durationMs / 7.5)
      : endAt !== undefined ? Math.max(0, endAt + RESULT_PAUSE_MS - performance.now())
      : simulation.revision !== undefined ? RESULT_PAUSE_MS : Math.round(PLAYBACK_SPEEDS[playbackSpeed].durationMs / 9);
    const timer = window.setTimeout(() => void advanceSimulation(
      simulation.phase === 'stage_transition' ? 'continue_stage' : 'next_match'), delay);
    return () => window.clearTimeout(timer);
  }, [view, playbackMode, playbackSpeed, simulation, busyAction, advanceSimulation, livePlaybackClock, endAt]);

  return (
    <GameContext.Provider
      value={{
        view,
        setView: navigate,
        competition,
        setCompetition: setCompetitionTab,
        competitionTab,
        setCompetitionTab,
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
        simulation,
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
        friendsLobbyOpen,
        setFriendsLobbyOpen,
        freeModePickerOpen,
        setFreeModePickerOpen,
        playbackMode,
        setPlaybackMode,
        playbackSpeed,
        setPlaybackSpeed,
        livePlaybackClock,
        playbackFinished,
        startNewGame,
        choosingDraftMode: Boolean(pendingDraft),
        cancelDraftMode: () => setPendingDraft(undefined),
        chooseDraftMode,
        nextLeagueSeason,
        playLeagueAgain,
        lockDraftSetup,
        rollSquad,
        placeCardInSlot,
        swapPitchSlots,
        launchSimulation,
        advanceSimulation,
        room,
        enterRoom,
        leaveRoom,
        markRoomReady,
        startRoomDraft,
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
