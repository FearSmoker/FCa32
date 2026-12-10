import type { GameApiClient } from '../types/api';
import { HttpGameApiClient } from './httpClient';
import { MockPreviewClient } from './mockPreviewClient';

export const isBackendConfigured = import.meta.env.VITE_PREVIEW_DATA !== 'true';
export const gameApi: GameApiClient = isBackendConfigured
  ? new HttpGameApiClient(import.meta.env.VITE_API_BASE_URL?.trim() ?? '')
  : new MockPreviewClient();
