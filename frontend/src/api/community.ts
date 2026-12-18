import { gameApi } from './index';
import { HttpGameApiClient } from './httpClient';
import type { SubmitDisputeRequest } from '../types/api';
import type { AlbumCatalogId, PitchSlotRole, TournamentSticker } from '../types/game';

export interface Account {
  id: string;
  handle: string | null;
  email: string;
  admin: boolean;
}

export interface AccountState {
  enabled: boolean;
  canSend: boolean;
  user: Account | null;
}

export type ReviewStatus = 'queued' | 'under_review' | 'approved' | 'declined';
export type SquadSuggestionPosition = PitchSlotRole | 'CF';
export interface SquadSuggestionPlayer {
  name: string;
  position: SquadSuggestionPosition;
  games?: number;
  goals?: number;
  suggestedOvr?: number;
  reason?: string;
}

export interface RatingSuggestion {
  id: string;
  kind: 'card' | 'squad';
  catalogId: AlbumCatalogId;
  title: string;
  teamName: string;
  edition: string;
  reasonCategory?: SubmitDisputeRequest['reasonCategory'];
  currentOvr?: number;
  suggestedOvr?: number;
  status: ReviewStatus;
  supportCount: number;
  supported: boolean;
  comment?: string;
  evidenceUrl?: string;
  players?: SquadSuggestionPlayer[];
  reviewNote?: string;
  author?: string;
}

const http = gameApi instanceof HttpGameApiClient ? gameApi : null;
const call = <T,>(path: string, body?: object, signal?: AbortSignal) => {
  if (!http) return Promise.reject(new Error('The community requires the live backend.'));
  return http.communityRequest<T>(path, body, signal);
};

export const communityApi = {
  account: (signal?: AbortSignal) => http ? call<AccountState>('/account', undefined, signal)
    : Promise.resolve({enabled: false, canSend: false, user: null}),
  requestLink: (email: string) => call<{sent: boolean}>('/account/sign-in', {email}),
  checkLink: (token: string, signal: AbortSignal) => call<{valid: boolean}>('/account/sign-in/check', {token}, signal),
  confirmLink: (token: string) => call<{user: Account}>('/account/sign-in/confirm', {token}),
  setHandle: (handle: string) => call<{user: Account}>('/account/handle', {handle}),
  signOut: () => call<{user: null}>('/account/sign-out', {}),
  list: (scope: 'public' | 'mine' | 'review', query: URLSearchParams, signal: AbortSignal) =>
    call<{items: RatingSuggestion[]; more: boolean}>(`/ratings${scope === 'public' ? '' : '/' + scope}?${query}`, undefined, signal),
  submitSquad: (body: {squadId: string; comment: string; evidenceUrl: string; players: SquadSuggestionPlayer[]}) =>
    call<{id: string}>('/ratings/squads', body),
  support: (id: string) => call<RatingSuggestion>(`/ratings/${id}/support`, {}),
  review: (id: string, status: Exclude<ReviewStatus, 'queued'>, note: string) =>
    call<RatingSuggestion>(`/ratings/${id}/review`, {status, note}),
  sticker: (id: string, signal?: AbortSignal) =>
    call<TournamentSticker>(`/account/stickers/${encodeURIComponent(id)}`, undefined, signal),
};
