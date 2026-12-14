import type {
  AlbumResponse,
  ApiErrorPayload,
  ArchiveSquadDetailResponse,
  ArchiveSquadsQuery,
  ArchiveSquadsResponse,
  BootstrapResponse,
  CreateFriendRoomRequest,
  FriendRoomMode,
  CreateSessionRequest,
  DraftPickRequest,
  FriendRoomResponse,
  GameApiClient,
  JoinFriendRoomRequest,
  PracticeRequest,
  PracticeResponse,
  PracticeTactics,
  SimulationAction,
  RollSquadRequest,
  PreMatchTactics,
  TacticsAnalysis,
  RoomLineupResponse,
  RoomReadyRequest,
  ScorerCompetition,
  ScorersResponse,
  SubmitDisputeRequest,
  SubmitDisputeResponse,
  SwapSlotsRequest,
  UpdateSetupRequest,
} from '../types/api';
import type {
  DraftSession,
  MatchReplay,
  SimulationSnapshot,
  TournamentSticker,
} from '../types/game';

export class ApiClientError extends Error {
  public readonly payload: ApiErrorPayload;
  public readonly status: number;
  public readonly retryAfterMs: number;

  constructor(status: number, payload: ApiErrorPayload, retryAfterMs = 0) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.payload = payload;
    this.retryAfterMs = retryAfterMs;
  }
}

function getBrowserToken() {
  const key = 'fca32.browserToken';
  try {
    const saved = localStorage.getItem(key);
    if (saved && /^[a-z0-9]{64}$/.test(saved)) return saved;
  } catch { /* storage is optional */ }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const value = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(key, value); } catch { /* keep the token in memory for this page */ }
  return value;
}

export class HttpGameApiClient implements GameApiClient {
  private readonly baseUrl: string;
  private readonly token = getBrowserToken();

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async request<T>(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    trackClock = false
  ): Promise<T> {
    const sentAt = performance.now();
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, {
      ...options,
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + this.token,
        ...(options.headers ?? {}),
      },
    });
    const receivedAt = performance.now();

    if (!res.ok) {
      let errPayload: ApiErrorPayload = {
        code: 'SERVER_ERROR',
        message: `Backend error (${res.status})`,
      };
      try {
        errPayload = (await res.json()) as ApiErrorPayload;
      } catch {
        // Ignore parse failure and surface HTTP status message
      }
      const retryAfterMs = (Number(res.headers.get('Retry-After')) || 0) * 1000;
      throw new ApiClientError(res.status, errPayload, retryAfterMs);
    }

    const data = await res.json() as T;
    if (trackClock) {
      const serverMs = Number(res.headers.get('Server-Timing')?.match(/^app;dur=([\d.]+)$/)?.[1]) || 0;
      const transit = Math.max(0, receivedAt - sentAt - serverMs) / 2;
      Object.assign(data as object, { clockReference: receivedAt - transit });
    }
    return data;
  }

  getBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
    return this.request<BootstrapResponse>('/bootstrap', { method: 'GET' }, signal);
  }

  communityRequest<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
    return this.request<T>(path, body ? {method: 'POST', body: JSON.stringify(body)} : {}, signal);
  }

  createSession(req: CreateSessionRequest, signal?: AbortSignal): Promise<DraftSession> {
    return this.request<DraftSession>(
      '/sessions',
      { method: 'POST', body: JSON.stringify(req) },
      signal
    );
  }

  updateSessionSetup(
    sessionId: string,
    req: UpdateSetupRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    return this.request<DraftSession>(
      `/sessions/${encodeURIComponent(sessionId)}/setup`,
      { method: 'PATCH', body: JSON.stringify(req) },
      signal
    );
  }

  rollSquad(
    sessionId: string,
    req: RollSquadRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    return this.request<DraftSession>(
      `/sessions/${encodeURIComponent(sessionId)}/roll`,
      { method: 'POST', body: JSON.stringify(req) },
      signal
    );
  }

  draftPick(
    sessionId: string,
    req: DraftPickRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    return this.request<DraftSession>(
      `/sessions/${encodeURIComponent(sessionId)}/picks`,
      { method: 'POST', body: JSON.stringify(req) },
      signal
    );
  }

  swapSlots(
    sessionId: string,
    req: SwapSlotsRequest,
    signal?: AbortSignal
  ): Promise<DraftSession> {
    return this.request<DraftSession>(
      `/sessions/${encodeURIComponent(sessionId)}/slots/swap`,
      { method: 'POST', body: JSON.stringify(req) },
      signal
    );
  }

  startSimulation(sessionId: string, signal?: AbortSignal, revision?: number): Promise<SimulationSnapshot> {
    return this.request<SimulationSnapshot>(
      `/sessions/${encodeURIComponent(sessionId)}/simulate/start`,
      { method: 'POST', body: JSON.stringify({ revision }) },
      signal,
      true
    );
  }

  advanceSimulation(
    sessionId: string,
    action: SimulationAction,
    signal?: AbortSignal,
    revision?: number,
    matchId?: string,
    playbackMode?: 'manual' | 'automatic'
  ): Promise<SimulationSnapshot> {
    return this.request<SimulationSnapshot>(
      `/sessions/${encodeURIComponent(sessionId)}/simulate/advance`,
      { method: 'POST', body: JSON.stringify({ action, revision, matchId, playbackMode }) },
      signal,
      true
    );
  }

  submitPreMatchTactics(id: string, request: PreMatchTactics) {
    return this.request<SimulationSnapshot>(`/sessions/${encodeURIComponent(id)}/simulate/tactics`,
      { method: 'POST', body: JSON.stringify(request) }, undefined, true);
  }

  getTournamentSticker(sessionId: string, signal?: AbortSignal): Promise<TournamentSticker> {
    return this.request<TournamentSticker>(
      `/sessions/${encodeURIComponent(sessionId)}/sticker`,
      { method: 'GET' },
      signal
    );
  }


  createFriendRoom(
    req: CreateFriendRoomRequest,
    signal?: AbortSignal
  ): Promise<FriendRoomResponse> {
    return this.request<FriendRoomResponse>(
      '/friends/rooms',
      { method: 'POST', body: JSON.stringify(req) },
      signal
    );
  }

  getSession(id: string, signal?: AbortSignal) {
    return this.request<DraftSession>(`/sessions/${encodeURIComponent(id)}`, {}, signal);
  }

  getRoom(code: string, signal?: AbortSignal) {
    return this.request<FriendRoomResponse>(`/friends/rooms/${encodeURIComponent(code)}`, {}, signal,true);
  }

  getRoomLineup(code: string, memberId: string, signal?: AbortSignal) {
    return this.request<RoomLineupResponse>(
      `/friends/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}/lineup`, {}, signal);
  }

  previewRoom(code: string, signal?: AbortSignal) {
    return this.request<{ requiresPassword: boolean; mode?: FriendRoomMode }>(`/friends/rooms/${encodeURIComponent(code)}/preview`, {}, signal);
  }

  readyRoom(code: string, req: RoomReadyRequest) {
    return this.request<{ room: FriendRoomResponse; draft: DraftSession }>(
      `/friends/rooms/${encodeURIComponent(code)}/ready`, { method: 'POST', body: JSON.stringify(req) });
  }

  startRoomDraft(code: string) {
    return this.request<FriendRoomResponse>(`/friends/rooms/${encodeURIComponent(code)}/start-draft`, {method:'POST'}, undefined,true);
  }

  restartRoomDraft(code: string) {
    return this.request<{ room: FriendRoomResponse; draft: DraftSession }>(
      `/friends/rooms/${encodeURIComponent(code)}/restart-draft`, { method: 'POST' }, undefined, true);
  }

  chooseRoomSquads(code: string, freeSquadIds: string[], revision: number | undefined) {
    return this.request<{ room: FriendRoomResponse; draft: DraftSession }>(
      `/friends/rooms/${encodeURIComponent(code)}/squads`, { method: 'POST', body: JSON.stringify({ freeSquadIds, revision }) });
  }

  resetDraft(id: string) {
    return this.request<{ reset: boolean }>(`/sessions/${encodeURIComponent(id)}/reset`, { method: 'POST' });
  }

  joinRoom(code: string, req: JoinFriendRoomRequest, signal?: AbortSignal) {
    return this.request<FriendRoomResponse>(`/friends/rooms/${encodeURIComponent(code)}/join`,
      { method: 'POST', body: JSON.stringify(req) }, signal);
  }

  leaveRoom(code: string) {
    return this.request<{left: boolean}>(`/friends/rooms/${encodeURIComponent(code)}/leave`, { method: 'POST' });
  }

  dissolveRoom(code: string) {
    return this.request<{ left: boolean }>(`/friends/rooms/${encodeURIComponent(code)}/dissolve`, { method: 'POST' });
  }

  getSimulation(id: string, signal?: AbortSignal) {
    return this.request<SimulationSnapshot>(`/sessions/${encodeURIComponent(id)}/simulate/state`, {}, signal, true);
  }

  getReplays(id: string, signal?: AbortSignal) {
    return this.request<{ rounds: Array<{ label: string; matches: MatchReplay[] }> }>(
      `/sessions/${encodeURIComponent(id)}/simulate/replays`, {}, signal);
  }

  getPractice(id: string, signal?: AbortSignal) {
    return this.request<PracticeResponse>(`/sessions/${encodeURIComponent(id)}/practice`, {}, signal);
  }

  getTacticsAnalysis(id: string, tactics: PracticeTactics, signal?: AbortSignal) {
    const query = new URLSearchParams(tactics);
    return this.request<TacticsAnalysis>(`/sessions/${encodeURIComponent(id)}/tactics?${query}`, {}, signal);
  }

  practiceAction(id: string, req: PracticeRequest) {
    return this.request<PracticeResponse>(`/sessions/${encodeURIComponent(id)}/practice`,
      { method: 'POST', body: JSON.stringify(req) });
  }

  nextSeason(id: string) {
    return this.request<DraftSession>(`/sessions/${encodeURIComponent(id)}/next-season`, { method: 'POST' });
  }

  getAlbum(competition: AlbumResponse['competition'], signal?: AbortSignal): Promise<AlbumResponse> {
    return this.request<AlbumResponse>(
      `/album?competition=${encodeURIComponent(competition)}`,
      { method: 'GET' },
      signal
    );
  }

  getScorers(competition: ScorerCompetition, signal?: AbortSignal): Promise<ScorersResponse> {
    return this.request<ScorersResponse>(`/scorers?competition=${encodeURIComponent(competition)}`, {}, signal);
  }

  queryArchiveSquads(
    query: ArchiveSquadsQuery,
    signal?: AbortSignal
  ): Promise<ArchiveSquadsResponse> {
    const params = new URLSearchParams({ competition: query.competition });
    if (query.catalogId) params.set('catalogId', query.catalogId);
    if (query.search) params.set('search', query.search);
    if (query.editionYear) params.set('editionYear', String(query.editionYear));
    if (query.draftRange) {
      params.set('fromEditionYear', String(query.draftRange.from));
      params.set('toEditionYear', String(query.draftRange.to));
    }
    if (query.playable) params.set('playable', 'true');
    if (query.stage) params.set('stage', query.stage);
    if (query.page) params.set('page', String(query.page));
    if (query.pageSize) params.set('pageSize', String(query.pageSize));
    return this.request<ArchiveSquadsResponse>(
      `/archive/squads?${params.toString()}`,
      { method: 'GET' },
      signal
    );
  }

  getArchiveSquadDetail(
    squadId: string,
    signal?: AbortSignal
  ): Promise<ArchiveSquadDetailResponse> {
    return this.request<ArchiveSquadDetailResponse>(
      `/archive/squads/${encodeURIComponent(squadId)}`,
      { method: 'GET' },
      signal
    );
  }

  submitRatingDispute(
    req: SubmitDisputeRequest,
    signal?: AbortSignal
  ): Promise<SubmitDisputeResponse> {
    return this.request<SubmitDisputeResponse>(
      '/disputes',
      { method: 'POST', body: JSON.stringify(req) },
      signal
    );
  }
}
