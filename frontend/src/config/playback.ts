export const PLAYBACK_SPEEDS = {
  slow: { label: 'Slow', durationMs: 20000 },
  normal: { label: 'Normal', durationMs: 12000 },
  fast: { label: 'Fast', durationMs: 6500 },
  ultra: { label: 'Ultra', durationMs: 3000 },
} as const;

export type PlaybackSpeed = keyof typeof PLAYBACK_SPEEDS;
export const DEFAULT_PLAYBACK_SPEED: PlaybackSpeed = 'normal';
