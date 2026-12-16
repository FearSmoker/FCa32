import type { FormationId, TacticalStyle } from '../types/game.ts';

type Role = 'stopper' | 'winner' | 'runner' | 'creator' | 'builder' | 'target' | 'finisher' | 'wide';
export interface TacticalTraits {
  press?: number;
  short?: number;
  direct?: number;
  width?: number;
  line?: number;
  block?: number;
  transition?: number;
  rotation?: number;
  marking?: number;
  aerial?: number;
  overlap?: number;
  invert?: number;
  falseNine?: number;
  sweeper?: boolean;
  deadBall?: number;
}

interface PlaystyleProfile {
  name: string;
  mindset: TacticalStyle;
  school: string;
  description: string;
  needs: readonly (readonly [readonly Role[], number])[];
  tempo: number;
  aggression: number;
  traits: TacticalTraits;
  formations: { good: readonly FormationId[]; poor: readonly FormationId[] };
}

// Positive line values push up, negative values drop deep. Other traits run from 0 to 1.
export const ADDITIONAL_PLAYSTYLES = {
  counter_pressing: {
    name: 'Counter-Pressing', mindset: 'attacking', school: 'press',
    description: 'Close the ball immediately after a turnover, then recover into shape if the first press fails.',
    needs: [[['runner', 'winner'], 5], [['creator', 'wide'], 2], [['stopper'], 2]],
    tempo: .03, aggression: 1.10, traits: { press: .83, short: .55, line: .35, transition: .62, block: .35 },
    formations: { good: ['4-2-2-2', '3-2-4-1', '4-3-3'], poor: ['5-4-1', '2-3-5'] },
  },
  deep_playmaker_build_up: {
    name: 'Deep Playmaker Build-Up', mindset: 'balanced', school: 'possession',
    description: 'Show for the ball around a deep playmaker and use that outlet to switch the point of attack.',
    needs: [[['builder'], 2], [['creator'], 2], [['runner', 'wide'], 3], [['stopper'], 2]],
    tempo: -.03, aggression: .95, traits: { short: .85, width: .55, direct: .38, line: -.12, block: .35 },
    formations: { good: ['4-1-4-1', '4-1-3-2', '3-2-4-1', '3-5-2'], poor: ['4-2-4', '1-3-3-3'] },
  },
  direct_long_ball: {
    name: 'Direct / Long Ball', mindset: 'balanced', school: 'direct',
    description: 'Bypass midfield, find an aerial outlet and send runners to challenge for the second ball.',
    needs: [[['target'], 2], [['winner', 'stopper'], 3], [['runner', 'wide'], 4]],
    tempo: .04, aggression: 1.05, traits: { direct: 1, aerial: .88, short: .05, width: .48, transition: .65, block: .25 },
    formations: { good: ['4-4-2', '4-1-3-2', '5-2-3', '4-2-4'], poor: ['4-6-0', '4-3-2-1'] },
  },
  false_nine_build_up: {
    name: 'False Nine Build-Up', mindset: 'attacking', school: 'possession',
    description: 'Drop the central forward toward midfield and send wide runners into the space left behind.',
    needs: [[['creator'], 3], [['runner', 'wide'], 4], [['builder'], 1]],
    tempo: -.005, aggression: .97, traits: { short: .86, rotation: .84, width: .64, line: .33, falseNine: .92 },
    formations: { good: ['4-6-0', '4-3-3', '3-4-3', '3-2-2-3'], poor: ['5-4-1', '4-2-4', '2-3-5'] },
  },
  fast_combination: {
    name: 'Fast Combination', mindset: 'attacking', school: 'possession',
    description: 'Use quick passes and a third player’s run to get through compact pockets.',
    needs: [[['creator', 'builder'], 4], [['runner'], 3], [['finisher'], 1]],
    tempo: .035, aggression: .98, traits: { short: .88, direct: .45, rotation: .67, width: .35, line: .39, transition: .35 },
    formations: { good: ['4-3-1-2', '4-2-2-2', '3-4-2-1'], poor: ['5-4-1', '2-3-5'] },
  },
  fluid_attacking: {
    name: 'Fluid Attacking', mindset: 'attacking', school: 'possession',
    description: 'Rotate the front line and advance a supporting midfielder when an attacker drops.',
    needs: [[['creator'], 3], [['runner', 'wide'], 4], [['builder', 'winner'], 2]],
    tempo: .025, aggression: .98, traits: { short: .72, rotation: .9, width: .7, line: .44, falseNine: .42 },
    formations: { good: ['3-2-4-1', '4-3-3', '3-3-1-3', '4-6-0'], poor: ['5-4-1', '4-5-1'] },
  },
  high_pressing: {
    name: 'High Pressing', mindset: 'ultra_attacking', school: 'press',
    description: 'Press the initial build-up high and push the defensive line up behind the press.',
    needs: [[['runner', 'winner'], 6], [['stopper'], 3]],
    tempo: .04, aggression: 1.12, traits: { press: .96, line: .77, width: .52, short: .44, transition: .57 },
    formations: { good: ['4-2-3-1', '3-4-3', '4-1-4-1', '4-2-2-2'], poor: ['5-4-1', '2-3-5'] },
  },
  inverted_full_backs: {
    name: 'Inverted Full-Backs', mindset: 'attacking', school: 'possession',
    description: 'Bring the full-backs into midfield in possession while wide forwards hold the touchlines.',
    needs: [[['runner', 'builder'], 4], [['wide'], 2], [['winner', 'stopper'], 2]],
    tempo: .005, aggression: .97, traits: { short: .88, rotation: .54, width: .61, line: .43, invert: .91 },
    formations: { good: ['4-3-3', '4-1-4-1', '4-2-3-1'], poor: ['3-4-1-2', '2-3-5', '3-2-5'] },
  },
  man_marking_system: {
    name: 'Man-Marking System', mindset: 'defensive', school: 'lowblock',
    description: 'Follow close opponents and contest their first touch. Rotations can pull markers out of position.',
    needs: [[['stopper'], 4], [['winner', 'runner'], 4], [['target', 'finisher'], 1]],
    tempo: -.025, aggression: 1.12, traits: { press: .48, line: -.26, block: .67, marking: .91, transition: .38 },
    formations: { good: ['1-3-3-3', '5-3-2', '4-4-1-1'], poor: ['3-2-1-4', '4-2-4'] },
  },
  offside_trap: {
    name: 'Offside Trap', mindset: 'attacking', school: 'press',
    description: 'Step up together to shorten the pitch. Early runs can expose a mistimed step.',
    needs: [[['stopper'], 4], [['builder', 'winner'], 3], [['runner'], 2]],
    tempo: .015, aggression: .99, traits: { press: .64, line: .94, short: .48, block: .32, rotation: .15 },
    formations: { good: ['4-4-2', '4-1-4-1', '3-4-3'], poor: ['1-3-3-3', '2-3-5', '5-4-1'] },
  },
  overlapping_full_backs: {
    name: 'Overlapping Full-Backs', mindset: 'attacking', school: 'wings',
    description: 'Send full-backs or wing-backs beyond the winger and supply the box from wide positions.',
    needs: [[['runner'], 3], [['wide', 'creator'], 3], [['target', 'finisher'], 2], [['winner'], 1]],
    tempo: .02, aggression: 1.02, traits: { width: .96, overlap: .94, line: .46, short: .64, direct: .4, aerial: .42 },
    formations: { good: ['4-3-3', '5-2-3', '3-4-2-1', '4-2-3-1'], poor: ['2-3-5', '3-2-5'] },
  },
  pass_and_move: {
    name: 'Pass and Move', mindset: 'balanced', school: 'possession',
    description: 'Move after the pass to open a return lane and keep the next receiver supported.',
    needs: [[['builder', 'creator'], 3], [['runner'], 4], [['finisher', 'wide'], 2]],
    tempo: .005, aggression: .97, traits: { short: .76, rotation: .61, width: .48, line: .15, direct: .35 },
    formations: { good: ['4-4-1-1', '4-3-3', '4-4-2', '3-4-1-2'], poor: ['5-4-1', '4-2-4'] },
  },
  physical_pressing: {
    name: 'Physical / Pressing', mindset: 'attacking', school: 'press',
    description: 'Contest duels aggressively and recover second balls to sustain pressure.',
    needs: [[['winner', 'stopper'], 4], [['runner'], 3], [['target'], 1]],
    tempo: .045, aggression: 1.23, traits: { press: .82, direct: .62, aerial: .59, line: .46, marking: .48, transition: .5 },
    formations: { good: ['4-4-2', '3-5-2', '4-2-2-2'], poor: ['4-6-0', '2-3-5'] },
  },
  positional_play: {
    name: 'Positional Play', mindset: 'attacking', school: 'possession',
    description: 'Occupy separate lanes to draw out defenders and create an unmarked third player.',
    needs: [[['creator', 'builder'], 5], [['wide'], 2], [['winner'], 1]],
    tempo: -.01, aggression: .94, traits: { short: .91, width: .73, rotation: .55, line: .45, invert: .32 },
    formations: { good: ['3-2-4-1', '4-3-3', '3-2-5', '4-2-3-1'], poor: ['5-4-1', '1-3-3-3'] },
  },
  possession_based: {
    name: 'Possession-Based', mindset: 'balanced', school: 'possession',
    description: 'Retain possession, recycle through midfield and advance when a clear lane opens.',
    needs: [[['builder', 'creator'], 5], [['runner', 'wide'], 3]],
    tempo: -.035, aggression: .92, traits: { short: .96, direct: .13, line: .06, width: .54, block: .18 },
    formations: { good: ['4-3-2-1', '4-3-3', '4-1-2-1-2', '3-2-2-3'], poor: ['4-2-4', '5-2-3'] },
  },
  pragmatic_defense: {
    name: 'Pragmatic Defense', mindset: 'ultra_defensive', school: 'lowblock',
    description: 'Protect central space, clear danger early and commit support only when a counter is available.',
    needs: [[['stopper', 'winner'], 6], [['runner', 'target', 'finisher'], 3]],
    tempo: -.065, aggression: .98, traits: { block: .94, line: -.85, direct: .54, aerial: .39, transition: .48 },
    formations: { good: ['5-4-1', '4-5-1', '4-4-1-1'], poor: ['2-3-5', '3-2-1-4', '4-2-4'] },
  },
  push_and_run: {
    name: 'Push and Run', mindset: 'attacking', school: 'possession',
    description: 'Play the ball and accelerate into space for the return pass before the defence resets.',
    needs: [[['runner'], 5], [['creator', 'builder'], 2], [['finisher', 'wide'], 2]],
    tempo: .045, aggression: 1, traits: { short: .66, direct: .52, transition: .74, rotation: .63, line: .33 },
    formations: { good: ['3-2-2-3', '3-2-5', '4-4-2', '4-1-3-2'], poor: ['5-4-1', '4-5-1'] },
  },
  set_piece_dominance: {
    name: 'Set-Piece Dominance', mindset: 'balanced', school: 'direct',
    description: 'Use strong aerial targets and delivery from wide areas to threaten at dead balls.',
    needs: [[['stopper', 'target'], 4], [['creator', 'builder'], 2], [['wide'], 2]],
    tempo: -.02, aggression: 1.04, traits: { deadBall: .95, aerial: .92, width: .68, direct: .61, line: -.12, block: .4 },
    formations: { good: ['4-4-2', '5-3-2', '3-4-1-2'], poor: ['4-6-0', '4-3-2-1'] },
  },
  short_build_up: {
    name: 'Short Build-Up', mindset: 'balanced', school: 'possession',
    description: 'Offer short passing outlets from the goalkeeper through the first midfield line.',
    needs: [[['builder'], 3], [['creator', 'runner'], 4], [['stopper'], 2]],
    tempo: -.025, aggression: .94, traits: { short: .94, direct: .17, line: -.12, width: .62, invert: .2 },
    formations: { good: ['4-2-3-1', '3-2-4-1', '4-1-2-1-2'], poor: ['2-3-5', '4-2-4'] },
  },
  sweeper_build_up: {
    name: 'Sweeper Build-Up', mindset: 'balanced', school: 'possession',
    description: 'Use the deepest defender as a spare passer who can step forward to start attacks.',
    needs: [[['builder'], 3], [['stopper'], 2], [['runner', 'wide'], 3]],
    tempo: -.015, aggression: .96, traits: { sweeper: true, short: .78, direct: .41, line: -.29, width: .57, block: .38 },
    formations: { good: ['1-3-3-3', '3-2-2-3', '3-5-2'], poor: ['2-3-5', '4-2-4'] },
  },
  total_football: {
    name: 'Total Football', mindset: 'ultra_attacking', school: 'possession',
    description: 'Exchange positions throughout the team. The nearest teammate covers each vacated lane.',
    needs: [[['runner', 'creator', 'builder'], 7], [['wide', 'winner'], 3]],
    tempo: .055, aggression: 1.04, traits: { short: .84, rotation: 1, width: .78, line: .74, press: .77, falseNine: .45 },
    formations: { good: ['4-3-3', '3-3-1-3', '3-2-5', '4-6-0'], poor: ['5-4-1', '5-3-2'] },
  },
  vertical_tiki_taka: {
    name: 'Vertical Tiki-Taka', mindset: 'attacking', school: 'possession',
    description: 'Use short forward passes and quick supporting runs to break the next line.',
    needs: [[['builder', 'creator'], 5], [['runner'], 3], [['finisher'], 1]],
    tempo: .02, aggression: 1, traits: { short: .91, direct: .51, rotation: .7, line: .48, press: .55, transition: .49 },
    formations: { good: ['4-3-3', '4-3-1-2', '4-2-2-2', '3-4-2-1'], poor: ['5-4-1', '4-5-1'] },
  },
  vertical_transition: {
    name: 'Vertical Transition', mindset: 'attacking', school: 'counter',
    description: 'Attack centrally at speed after a regain, before the opposition can recover its shape.',
    needs: [[['runner'], 4], [['winner', 'builder'], 3], [['finisher', 'target'], 2]],
    tempo: .05, aggression: 1.07, traits: { transition: .94, direct: .74, short: .45, line: .34, width: .42, press: .56 },
    formations: { good: ['4-2-2-2', '3-4-1-2', '5-2-3', '4-2-4'], poor: ['4-6-0', '5-4-1'] },
  },
  zona_mista: {
    name: 'Zona Mista', mindset: 'defensive', school: 'lowblock',
    description: 'Mix zonal cover with specific marking assignments and release a wide outlet on regains.',
    needs: [[['stopper', 'winner'], 4], [['runner', 'wide'], 3], [['builder', 'creator'], 2]],
    tempo: -.03, aggression: 1.06, traits: { block: .71, marking: .63, line: -.53, width: .48, transition: .57, sweeper: true },
    formations: { good: ['1-3-3-3', '4-1-3-2', '3-5-1-1', '5-3-2'], poor: ['2-3-5', '4-2-4'] },
  },
  zonal_pressing: {
    name: 'Zonal Pressing', mindset: 'balanced', school: 'press',
    description: 'Keep zonal distances and trigger pressure together when the ball enters a chosen lane.',
    needs: [[['winner', 'runner'], 5], [['stopper'], 3], [['builder', 'creator'], 1]],
    tempo: .005, aggression: 1.04, traits: { press: .76, block: .57, line: .25, short: .49, transition: .45, marking: .18 },
    formations: { good: ['4-4-2', '4-1-4-1', '4-2-3-1', '3-4-2-1'], poor: ['3-2-1-4', '2-3-5'] },
  },
} as const satisfies Record<string, PlaystyleProfile>;

export const enginePlaystyleId = (id: string) => id.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
