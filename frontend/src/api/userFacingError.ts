import { ApiClientError } from './httpClient';

const messages: Record<string, string> = {
  CATALOG_NOT_FOUND: 'That competition is unavailable.',
  COMMUNITY_DISABLED: 'The ratings community is currently unavailable.',
  COMMUNITY_UNAVAILABLE: 'The community database is temporarily unavailable. Try again shortly.',
  DAILY_COMPLETED: 'You already finished today’s challenge.',
  DAILY_EXPIRED: 'This daily challenge has expired.',
  DUPLICATE_PLAYER_IDENTITY: 'That player is already in your XI.',
  DRAFT_SETUP_LOCKED: 'Draft setup is locked.',
  HOST_ONLY: 'Only the room host can do that.',
  GUEST_LIMIT: 'You’ve used all five guest suggestions in this browser. Sign in to send another.',
  HANDLE_SET: 'Your handle is already set.',
  HANDLE_TAKEN: 'That handle is in use. Choose another.',
  INVALID_FORMATION: 'Your current lineup does not fit that formation.',
  LINK_EXPIRED: 'This sign-in link is invalid. It may have expired, been replaced, or already been used. Request a new one.',
  MAIL_UNAVAILABLE: 'The sign-in email could not be sent. Try again shortly.',
  NOT_YOUR_TURN: 'Wait for your next pick.',
  NO_REROLLS_LEFT: 'You have used all your rerolls for this pick.',
  PLAYBACK_IN_PROGRESS: 'Wait for full time or skip the match.',
  RATE_LIMITED: 'Too many attempts. Try again in a moment.',
  REVIEW_CHANGED: 'The suggestion has changed. Refresh the review queue.',
  REVIEW_FORBIDDEN: 'This review queue is private.',
  ROOM_FULL: 'This room is full.',
  ROOM_LOCKED: 'The room setup is locked.',
  ROOM_NOT_FOUND: 'No room matches that code.',
  ROOM_PASSWORD: 'Check the room password and try again.',
  SESSION_INCOMPLETE: 'Every player needs a complete XI before kickoff.',
  SESSION_NOT_FOUND: 'This draft is no longer available.',
  SIGN_IN_REQUIRED: 'Sign in to continue.',
  SIGN_IN_UNAVAILABLE: 'Email sign-in is currently unavailable.',
  SLOT_INCOMPATIBLE: 'The player cannot move to that position.',
  SQUAD_NOT_FOUND: 'This squad is no longer available.',
  STICKER_NOT_FOUND: 'This sticker is outside your album.',
  SUGGESTION_REVIEWED: 'This suggestion has already been reviewed.',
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
  'Enter a valid email address.',
  'Use 3–24 letters, numbers or underscores.',
  'Use a public HTTP or HTTPS evidence link.',
  'Suggest a rating above the current OVR.',
  'Suggest a rating below the current OVR.',
  'Choose available AI opponent seasons in chronological order.',
]);

export function userFacingError(error: unknown, fallback: string) {
  if (!(error instanceof ApiClientError)) return fallback;
  const { code, message } = error.payload;
  if (code === 'OPPONENT_RANGE_TOO_SMALL' || code === 'HISTORICAL_TACTICS_UNAVAILABLE') return message;
  if (Object.hasOwn(messages, code)) return messages[code];
  if (error.status < 500 && (code === 'INVALID_REQUEST' || code === 'INVALID_STATE') && formMessages.has(message)) return message;
  return fallback;
}
