import type { SimulationPreset, TacticalStyle, TournamentStart } from '../types/game';
import { ADDITIONAL_PLAYSTYLES } from './tacticalPlaystyles.ts';

export const SIMULATION_PRESETS: Record<SimulationPreset, string> = {
  realistic: 'Realistic', skillful: 'Skillful', arcade: 'Arcade', mastermind: 'Mastermind',
};

const originalPlaystyles = {
  ultra_defensive: [['ultra_low_block', 'Ultra Low Block'], ['catenaccio', 'Catenaccio']],
  defensive: [['low_block', 'Low Block / Defensive'], ['long_ball_counter', 'Long-Ball Counter']],
  balanced: [['mid_block', 'Mid-Block Compact'], ['short_ball_counter', 'Short-Ball Counter'], ['wide_build_up', 'Wide Build-Up']],
  attacking: [['tiki_taka', 'Tiki-Taka'], ['vertical_possession', 'Vertical Possession'], ['wing_play', 'Wing Play']],
  ultra_attacking: [['high_line', 'High Defensive Line'], ['gegenpress', 'Gegenpressing'], ['all_out', 'All-Out Attack']],
} as const satisfies Record<TacticalStyle, readonly (readonly [string, string])[]>;

export const PLAYSTYLES: Record<TacticalStyle, readonly (readonly [string, string])[]> = { ...originalPlaystyles };
for (const [id, profile] of Object.entries(ADDITIONAL_PLAYSTYLES)) {
  PLAYSTYLES[profile.mindset] = [...PLAYSTYLES[profile.mindset], [id, profile.name]];
}

export const MINDSET_LABELS: Record<TacticalStyle, string> = {
  ultra_defensive: 'Ultra Defensive', defensive: 'Defensive', balanced: 'Balanced',
  attacking: 'Attacking', ultra_attacking: 'Ultra Attacking',
};

export const START_LABELS: Record<TournamentStart, string> = {
  full: 'Full tournament', KO_PO: 'Knockout Play-offs', R32: 'Round of 32',
  R16: 'Round of 16', QF: 'Quarter-finals', SF: 'Semi-finals', FINAL: 'Final',
};
