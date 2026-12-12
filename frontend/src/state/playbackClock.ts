import { useEffect, useLayoutEffect, useState } from 'react';
import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../config/playback';
import type { SimulationSnapshot } from '../types/game';

function timeSinceKickoff(snapshot: SimulationSnapshot): number {
  if (snapshot.startedAt === undefined) return 0;
  if (snapshot.serverTime === undefined || snapshot.clockReference === undefined) {
    return Date.now() - snapshot.startedAt;
  }
  return snapshot.serverTime - snapshot.startedAt + performance.now() - snapshot.clockReference;
}

export function playbackFixtureKey(snapshot: SimulationSnapshot | null) {
  if (snapshot?.preMatch) return null;
  const firstMatch = snapshot?.roundMatches?.[0];
  return firstMatch ? `${snapshot.sessionId}:${firstMatch.matchId}:${snapshot.playbackIndex ?? 0}` : null;
}

export interface LivePlaybackClock {
  origin: number;
  durationMs: number;
}

export function useLivePlayback(snapshot: SimulationSnapshot | null, speed: PlaybackSpeed, visible: boolean) {
  const key = playbackFixtureKey(snapshot);
  const durationMs = PLAYBACK_SPEEDS[speed].durationMs;
  const [clock, setClock] = useState<(LivePlaybackClock & { key: string }) | null>(null);
  const [, tick] = useState(0);

  useLayoutEffect(() => {
    if (!snapshot || !key) {
      setClock(null);
      return;
    }
    if (!visible) return;
    const now = performance.now();
    const kickoffWait = Math.min(450, Math.max(0, -timeSinceKickoff(snapshot)));
    setClock(previous => {
      if (previous?.key !== key) return { key, durationMs, origin: now + kickoffWait };
      if (previous.durationMs === durationMs) return previous;
      const elapsed = now - previous.origin;
      if (elapsed < 0) return { ...previous, durationMs };
      const resized = elapsed < previous.durationMs ? elapsed / previous.durationMs * durationMs
        : durationMs + elapsed - previous.durationMs;
      return { key, durationMs, origin: now - resized };
    });
  }, [snapshot, key, durationMs, visible]);

  const activeClock = clock?.key === key ? clock : null;
  const endAt = activeClock ? activeClock.origin + activeClock.durationMs : undefined;
  const skipped = snapshot?.playbackMatchId && snapshot.skippedMatchIds?.includes(snapshot.playbackMatchId);
  const finished = !key || Boolean(skipped) || (endAt !== undefined && performance.now() >= endAt);
  useEffect(() => {
    if (!visible || finished || endAt === undefined) return;
    const timer = window.setTimeout(() => tick(value => value + 1), Math.max(0, endAt - performance.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [visible, finished, endAt]);

  return { clock: activeClock, finished, endAt: skipped ? undefined : endAt };
}
