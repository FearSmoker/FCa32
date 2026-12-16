import { FORMATIONS } from '../config/brand.ts';
import { ADDITIONAL_PLAYSTYLES, type TacticalTraits } from '../config/tacticalPlaystyles.ts';
import legacy from './tactics-data.json' with { type: 'json' };

const labelById = {
  ultra_low_block: 'Ultra Low Block', catenaccio: 'Catenaccio', low_block: 'Low Block',
  long_ball_counter: 'Long-Ball Counter', mid_block: 'Adaptive Mid Block', short_ball_counter: 'Short-Ball Counter',
  wide_build_up: 'Wide Build-Up', tiki_taka: 'Tiki-Taka', vertical_possession: 'Vertical Possession',
  wing_play: 'Wing Play', high_line: 'High Line', gegenpress: 'Gegenpress', all_out: 'All-Out Attack',
} as const;

const lineNames = { GK: 'GK', DF: 'DEF', MF: 'MID', FW: 'ATT' };
const formations = Object.fromEntries(Object.entries(FORMATIONS).map(([id, shape]) => [
  id, { players: shape.slots.map(({ role, line, x, y }) => ({
    role, line: lineNames[line], x, y, side: x < 41 ? 'L' : x > 59 ? 'R' : 'C',
  })) },
]));

function movement(traits: TacticalTraits) {
  const {
    line = 0, block = 0, press = .4, short = .45, width = .45, direct = .4, transition = .35,
    aerial = .15, overlap = 0, invert = 0, falseNine = 0, rotation = 0, marking = 0, sweeper = false,
  } = traits;
  return {
    defLineShift: -13 * line + 3 * block,
    attLineShift: -5 - 6 * transition - 4 * line,
    hCompact: 1 - .29 * block - .07 * press,
    vCompact: 1 - .26 * block - .10 * press,
    widthStretch: .85 + .4 * width,
    pressIntensity: press,
    pressTriggerY: 27 + 25 * press,
    passTempo: .82 + .42 * short + .31 * transition,
    directness: direct,
    aerialChance: .06 + .63 * aerial,
    wingBias: width,
    counterSpeed: .88 + .48 * transition,
    sweeperDrop: sweeper,
    highKeeper: line > .6 || short > .86,
    overlap, invert, falseNine, rotation, marking,
  };
}

const original = Object.fromEntries(Object.entries(labelById).map(([key, label])=>[key,legacy.playstyles[label]]));
const added = Object.fromEntries(Object.entries(ADDITIONAL_PLAYSTYLES).map(([id, profile])=>[id,movement(profile.traits)]));
export const tacticalData = { formations, playstyles: { ...legacy.playstyles, ...original, ...added } };
