const key = 'fca32.activeDraft';
export const resumeWindowMs = 10 * 60 * 1000;
const completedResultsWindowMs = 5 * 60 * 1000;

export function completedResultsExpiry(completedAt: string): number {
  const timestamp = Date.parse(completedAt);
  return (Number.isFinite(timestamp) ? timestamp : Date.now()) + completedResultsWindowMs;
}

interface RecentSession {
  id: string;
  expiresAt: number;
}

export function readRecentSession(): RecentSession | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    let saved: Partial<RecentSession> | null = null;
    try {
      saved = JSON.parse(raw);
    } catch { /* older versions stored only the session ID */ }
    if (saved && typeof saved.id === 'string' && saved.id && typeof saved.expiresAt === 'number' &&
        Number.isFinite(saved.expiresAt) && saved.expiresAt > Date.now()) {
      return { id: saved.id, expiresAt: saved.expiresAt };
    }
    localStorage.removeItem(key);
  } catch { /* browser storage is optional */ }
  return null;
}

export function saveRecentSession(id: string, expiresAt: number) {
  try {
    localStorage.setItem(key, JSON.stringify({ id, expiresAt }));
  } catch { /* browser storage is optional */ }
}

export function forgetRecentSession(id: string, expiresAt = Infinity) {
  const saved = readRecentSession();
  if (saved?.id !== id || saved.expiresAt > expiresAt) return;
  try {
    localStorage.removeItem(key);
  } catch { /* browser storage is optional */ }
}
