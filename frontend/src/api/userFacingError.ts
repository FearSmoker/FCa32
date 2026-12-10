import { ApiClientError } from './httpClient';

const messages: Record<string, string> = {
  CATALOG_NOT_FOUND: 'That competition is unavailable.',
  DUPLICATE_PLAYER_IDENTITY: 'That player is already in your XI.',
  DRAFT_SETUP_LOCKED: 'Draft setup is locked.',
  HOST_ONLY: 'Only the room host can do that.',
  INVALID_FORMATION: 'Your current lineup does not fit that formation.',
  NOT_YOUR_TURN: 'Wait for your next pick.',
  NO_REROLLS_LEFT: 'You have used all your rerolls for this pick.',
  PLAYBACK_IN_PROGRESS: 'Wait for full time or skip the match.',
  RATE_LIMITED: 'Too many attempts. Try again in a moment.',
  ROOM_FULL: 'This room is full.',
  ROOM_LOCKED: 'The room setup is locked.',
  ROOM_NOT_FOUND: 'No room matches that code.',
  ROOM_PASSWORD: 'Check the room password and try again.',
  SESSION_INCOMPLETE: 'Every player needs a complete XI before kickoff.',
  SESSION_NOT_FOUND: 'This draft is no longer available.',
  SLOT_INCOMPATIBLE: 'The player cannot move to that position.',
  SQUAD_NOT_FOUND: 'This squad is no longer available.',
  STALE_DRAFT: 'The lineup has changed. Review the latest picks and try again.',
  TEAM_NAME_TAKEN: 'This team name is already in use.',
};

const formMessages = new Set([
  'Invalid team name.',
  'Invalid room name.',
  'Password must be 4–72 characters.',
  'Select a formation, mindset, and playstyle.',
  'Use at least one letter or number in your team name.',
  'Choose a club for this season.',
  'Choose a club from the selected season.',
  'Choose an available league season.',
  'Choose one to eleven Free mode squads.',
  'Roll a squad first.',
  'Your XI is already full.',
  'The line-up is locked for kickoff.',
  'The league draft uses the selected season.',
  'No other eligible squad can fill your remaining positions.',
  'No archived squad can fill your remaining positions.',
  'This daily challenge has expired.',
  'This tournament has already started.',
  'Wait until each manager is ready.',
  'Finish the current league season first.',
]);

export function userFacingError(error: unknown, fallback: string) {
  if (!(error instanceof ApiClientError) || error.status >= 500) return fallback;
  const { code, message } = error.payload;
  if (Object.hasOwn(messages, code)) return messages[code];
  if ((code === 'INVALID_REQUEST' || code === 'INVALID_STATE') && formMessages.has(message)) return message;
  return fallback;
}
