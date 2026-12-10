import type { SimulationPreset, TacticalStyle, TournamentStart } from '../types/game';

export const SIMULATION_PRESETS: Record<SimulationPreset, string> = {
  realistic: 'Realistic', skillful: 'Skillful', arcade: 'Arcade', mastermind: 'Mastermind',
};

export const PLAYSTYLES = {
  ultra_defensive: [['ultra_low_block', 'Ultra Low Block'], ['catenaccio', 'Catenaccio']],
  defensive: [['low_block', 'Low Block'], ['long_ball_counter', 'Long-Ball Counter']],
  balanced: [['mid_block', 'Adaptive Mid Block'], ['short_ball_counter', 'Short-Ball Counter'], ['wide_build_up', 'Wide Build-Up']],
  attacking: [['tiki_taka', 'Tiki-Taka'], ['vertical_possession', 'Vertical Possession'], ['wing_play', 'Wing Play']],
  ultra_attacking: [['high_line', 'High Line'], ['gegenpress', 'Gegenpress'], ['all_out', 'All-Out Attack']],
} as const satisfies Record<TacticalStyle, readonly (readonly [string, string])[]>;

export const MINDSET_LABELS: Record<TacticalStyle, string> = {
  ultra_defensive: 'Ultra Defensive', defensive: 'Defensive', balanced: 'Balanced',
  attacking: 'Attacking', ultra_attacking: 'Ultra Attacking',
};

export const START_LABELS: Record<TournamentStart, string> = {
  full: 'Full tournament', KO_PO: 'Knockout Play-offs', R32: 'Round of 32',
  R16: 'Round of 16', QF: 'Quarter-finals', SF: 'Semi-finals', FINAL: 'Final',
};
