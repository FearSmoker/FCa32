import type {
  CompetitionCode,
  DifficultyMode,
  FormationConfig,
  FormationId,
  LanguageCode,
  TacticalStyle,
  TournamentSticker,
} from '../types/game';

export const BRAND_CONFIG = {
  appName: 'FCa32',
  appSubtitle: 'DRAFT · LINK · PREDICT',
  version: '1.0',
  apiPrefix: '/api/v1',
} as const;

export const COMPETITIONS_META: Record<
  CompetitionCode,
  {
    code: CompetitionCode;
    name: string;
    shortName: string;
    perfectScore: number;
    perfectLabel: string;
    formatHint: string;
    accentColor: string;
    accentContrast: string;
  }
> = {
  worldcup: {
    code: 'worldcup',
    name: 'FIFA World Cup',
    shortName: 'World Cup',
    perfectScore: 8,
    perfectLabel: '8-0',
    formatHint: '3 Group Matches · R32 · R16 · QF · SF · Final',
    accentColor: 'var(--wc-accent)',
    accentContrast: '#ffffff',
  },
  ucl: {
    code: 'ucl',
    name: 'UEFA Champions League',
    shortName: 'Champions League',
    perfectScore: 15,
    perfectLabel: '15-0',
    formatHint: '8 League Phase Matchdays · Two-Legged Knockouts · Final',
    accentColor: 'var(--ucl-accent)',
    accentContrast: '#ffffff',
  },
  euro: {
    code: 'euro', name: 'UEFA European Championship', shortName: 'EURO',
    perfectScore: 7, perfectLabel: '7-0', formatHint: '3 Group Matches · R16 · QF · SF · Final',
    accentColor: 'var(--ucl-accent)', accentContrast: '#ffffff',
  },
  copa: {
    code: 'copa', name: 'Copa América', shortName: 'Copa América',
    perfectScore: 6, perfectLabel: '6-0', formatHint: '3 Group Matches · QF · SF · Final',
    accentColor: 'var(--wc-accent)', accentContrast: '#141414',
  },
};

export const COMPETITION_TABS = [
  ['worldcup', 'World Cup'], ['ucl', 'UCL'], ['euro', 'EURO'], ['copa', 'Copa América'], ['leagues', 'Leagues'],
] as const;
export const isCupCompetition = (code: string): code is CompetitionCode => Object.hasOwn(COMPETITIONS_META, code);
export const isNationalCup = (code: string) => code === 'worldcup' || code === 'euro' || code === 'copa';
export const supportsCupStart = (code: string, start: string) =>
  (start !== 'KO_PO' || code === 'ucl') && (start !== 'R32' || code === 'ucl' || code === 'worldcup') &&
  (start !== 'R16' || code !== 'copa');

export function getCupChallenge(sticker: TournamentSticker) {
  if (sticker.leagueId || sticker.leagueName || sticker.season) return null;
  const target = COMPETITIONS_META[sticker.competition];
  return {
    target: target.perfectLabel,
    passed: sticker.isChampion && sticker.wins === target.perfectScore && sticker.draws === 0 && sticker.losses === 0,
  };
}

function formationRows(formation: FormationId, rows: Array<{
  line: 'GK' | 'DF' | 'MF' | 'FW';
  roles: readonly FormationConfig['slots'][number]['role'][];
  y: number | readonly number[];
  x?: readonly number[];
}>): FormationConfig {
  const slots = rows.flatMap(({ line, roles, y, x }) => roles.map((role, i) => ({
    line, role, y: typeof y === 'number' ? y : y[i], x: x?.[i] ?? (roles.length === 1 ? 50 : 15 + 70 * i / (roles.length - 1)),
  }))).map((slot, slotIndex) => ({ ...slot, slotIndex }));
  return {
    formation, slots, goalkeepers: 1, canonicalInDataset: false,
    defenders: slots.filter(s => s.line === 'DF').length,
    midfielders: slots.filter(s => s.line === 'MF').length,
    forwards: slots.filter(s => s.line === 'FW').length,
  };
}
const keeper = { line: 'GK', roles: ['GK'], y: 88 } as const;
const backFour = { line: 'DF', roles: ['LB', 'CB', 'CB', 'RB'], y: 70 } as const;
const backThree = { line: 'DF', roles: ['CB', 'CB', 'CB'], y: 71 } as const;
const striker = { line: 'FW', roles: ['ST'], y: 14 } as const;
const twoStrikers = { line: 'FW', roles: ['ST', 'ST'], y: 17 } as const;

export const LEGACY_FORMATIONS = {
  '4-1-4-1': formationRows('4-1-4-1', [keeper, backFour,
    { line: 'MF', roles: ['DM'], y: 56 }, { line: 'MF', roles: ['LM','CM','CM','RM'], y: 37 }, striker]),
  '4-3-1-2': formationRows('4-3-1-2', [keeper, backFour,
    { line: 'MF', roles: ['CM','DM','CM'], y: 50 }, { line: 'MF', roles: ['AM'], y: 31 }, twoStrikers]),
  '4-2-2-2': formationRows('4-2-2-2', [keeper, backFour,
    { line: 'MF', roles: ['DM','DM'], y: 52 }, { line: 'MF', roles: ['AM','AM'], y: 33 }, twoStrikers]),
  '5-4-1': formationRows('5-4-1', [keeper, { line: 'DF', roles: ['LWB','CB','CB','CB','RWB'], y: 70 },
    { line: 'MF', roles: ['LM','CM','CM','RM'], y: 42 }, striker]),
  '3-4-2-1': formationRows('3-4-2-1', [keeper, backThree,
    { line: 'MF', roles: ['LM','CM','CM','RM'], y: 48 }, { line: 'MF', roles: ['AM','AM'], y: 30 }, striker]),
  '3-3-1-3': formationRows('3-3-1-3', [keeper, backThree,
    { line: 'MF', roles: ['CM','DM','CM'], y: 50 }, { line: 'MF', roles: ['AM'], y: 35 },
    { line: 'FW', roles: ['LW','ST','RW'], y: 18 }]),
  '4-3-2-1': formationRows('4-3-2-1', [keeper, backFour, { line: 'MF', roles: ['CM','DM','CM'], y: 51 },
    { line: 'MF', roles: ['AM','AM'], y: 32 }, striker]),
  '4-3-3': {
    formation: '4-3-3',
    goalkeepers: 1,
    defenders: 4,
    midfielders: 3,
    forwards: 3,
    canonicalInDataset: true,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'LB', line: 'DF', x: 17, y: 69 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 38, y: 72 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 62, y: 72 },
      { slotIndex: 4, role: 'RB', line: 'DF', x: 83, y: 69 },
      { slotIndex: 5, role: 'DM', line: 'MF', x: 50, y: 55 },
      { slotIndex: 6, role: 'CM', line: 'MF', x: 29, y: 42 },
      { slotIndex: 7, role: 'AM', line: 'MF', x: 71, y: 42 },
      { slotIndex: 8, role: 'LW', line: 'FW', x: 20, y: 24 },
      { slotIndex: 9, role: 'ST', line: 'FW', x: 50, y: 16 },
      { slotIndex: 10, role: 'RW', line: 'FW', x: 80, y: 24 },
    ],
  },
  '4-4-2': {
    formation: '4-4-2',
    goalkeepers: 1,
    defenders: 4,
    midfielders: 4,
    forwards: 2,
    canonicalInDataset: true,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'LB', line: 'DF', x: 17, y: 69 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 38, y: 72 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 62, y: 72 },
      { slotIndex: 4, role: 'RB', line: 'DF', x: 83, y: 69 },
      { slotIndex: 5, role: 'LM', line: 'MF', x: 16, y: 44 },
      { slotIndex: 6, role: 'CM', line: 'MF', x: 38, y: 49 },
      { slotIndex: 7, role: 'CM', line: 'MF', x: 62, y: 49 },
      { slotIndex: 8, role: 'RM', line: 'MF', x: 84, y: 44 },
      { slotIndex: 9, role: 'ST', line: 'FW', x: 36, y: 19 },
      { slotIndex: 10, role: 'ST', line: 'FW', x: 64, y: 19 },
    ],
  },
  '4-2-3-1': {
    formation: '4-2-3-1',
    goalkeepers: 1,
    defenders: 4,
    midfielders: 5,
    forwards: 1,
    canonicalInDataset: false,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'LB', line: 'DF', x: 17, y: 70 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 38, y: 73 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 62, y: 73 },
      { slotIndex: 4, role: 'RB', line: 'DF', x: 83, y: 70 },
      { slotIndex: 5, role: 'DM', line: 'MF', x: 36, y: 54 },
      { slotIndex: 6, role: 'DM', line: 'MF', x: 64, y: 54 },
      { slotIndex: 7, role: 'LM', line: 'MF', x: 19, y: 35 },
      { slotIndex: 8, role: 'AM', line: 'MF', x: 50, y: 35 },
      { slotIndex: 9, role: 'RM', line: 'MF', x: 81, y: 35 },
      { slotIndex: 10, role: 'ST', line: 'FW', x: 50, y: 16 },
    ],
  },
  '4-2-4': {
    formation: '4-2-4',
    goalkeepers: 1,
    defenders: 4,
    midfielders: 2,
    forwards: 4,
    canonicalInDataset: false,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'LB', line: 'DF', x: 17, y: 70 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 38, y: 73 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 62, y: 73 },
      { slotIndex: 4, role: 'RB', line: 'DF', x: 83, y: 70 },
      { slotIndex: 5, role: 'CM', line: 'MF', x: 36, y: 49 },
      { slotIndex: 6, role: 'CM', line: 'MF', x: 64, y: 49 },
      { slotIndex: 7, role: 'LW', line: 'FW', x: 16, y: 25 },
      { slotIndex: 8, role: 'ST', line: 'FW', x: 38, y: 17 },
      { slotIndex: 9, role: 'ST', line: 'FW', x: 62, y: 17 },
      { slotIndex: 10, role: 'RW', line: 'FW', x: 84, y: 25 },
    ],
  },
  '3-5-2': {
    formation: '3-5-2',
    goalkeepers: 1,
    defenders: 3,
    midfielders: 5,
    forwards: 2,
    canonicalInDataset: true,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'CB', line: 'DF', x: 25, y: 71 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 50, y: 73 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 75, y: 71 },
      { slotIndex: 4, role: 'LM', line: 'MF', x: 14, y: 45 },
      { slotIndex: 5, role: 'DM', line: 'MF', x: 36, y: 53 },
      { slotIndex: 6, role: 'CM', line: 'MF', x: 64, y: 53 },
      { slotIndex: 7, role: 'AM', line: 'MF', x: 50, y: 35 },
      { slotIndex: 8, role: 'RM', line: 'MF', x: 86, y: 45 },
      { slotIndex: 9, role: 'ST', line: 'FW', x: 36, y: 18 },
      { slotIndex: 10, role: 'ST', line: 'FW', x: 64, y: 18 },
    ],
  },
  '5-3-2': {
    formation: '5-3-2',
    goalkeepers: 1,
    defenders: 5,
    midfielders: 3,
    forwards: 2,
    canonicalInDataset: true,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'LWB', line: 'DF', x: 14, y: 63 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 32, y: 72 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 50, y: 74 },
      { slotIndex: 4, role: 'CB', line: 'DF', x: 68, y: 72 },
      { slotIndex: 5, role: 'RWB', line: 'DF', x: 86, y: 63 },
      { slotIndex: 6, role: 'CM', line: 'MF', x: 29, y: 43 },
      { slotIndex: 7, role: 'DM', line: 'MF', x: 50, y: 51 },
      { slotIndex: 8, role: 'CM', line: 'MF', x: 71, y: 43 },
      { slotIndex: 9, role: 'ST', line: 'FW', x: 36, y: 19 },
      { slotIndex: 10, role: 'ST', line: 'FW', x: 64, y: 19 },
    ],
  },
  '4-5-1': {
    formation: '4-5-1',
    goalkeepers: 1,
    defenders: 4,
    midfielders: 5,
    forwards: 1,
    canonicalInDataset: true,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'LB', line: 'DF', x: 17, y: 70 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 38, y: 73 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 62, y: 73 },
      { slotIndex: 4, role: 'RB', line: 'DF', x: 83, y: 70 },
      { slotIndex: 5, role: 'LM', line: 'MF', x: 15, y: 42 },
      { slotIndex: 6, role: 'DM', line: 'MF', x: 36, y: 54 },
      { slotIndex: 7, role: 'AM', line: 'MF', x: 50, y: 34 },
      { slotIndex: 8, role: 'DM', line: 'MF', x: 64, y: 54 },
      { slotIndex: 9, role: 'RM', line: 'MF', x: 85, y: 42 },
      { slotIndex: 10, role: 'ST', line: 'FW', x: 50, y: 16 },
    ],
  },
  '3-4-3': {
    formation: '3-4-3',
    goalkeepers: 1,
    defenders: 3,
    midfielders: 4,
    forwards: 3,
    canonicalInDataset: true,
    slots: [
      { slotIndex: 0, role: 'GK', line: 'GK', x: 50, y: 88 },
      { slotIndex: 1, role: 'CB', line: 'DF', x: 25, y: 71 },
      { slotIndex: 2, role: 'CB', line: 'DF', x: 50, y: 73 },
      { slotIndex: 3, role: 'CB', line: 'DF', x: 75, y: 71 },
      { slotIndex: 4, role: 'LM', line: 'MF', x: 16, y: 45 },
      { slotIndex: 5, role: 'CM', line: 'MF', x: 38, y: 49 },
      { slotIndex: 6, role: 'CM', line: 'MF', x: 62, y: 49 },
      { slotIndex: 7, role: 'RM', line: 'MF', x: 84, y: 45 },
      { slotIndex: 8, role: 'LW', line: 'FW', x: 20, y: 24 },
      { slotIndex: 9, role: 'ST', line: 'FW', x: 50, y: 16 },
      { slotIndex: 10, role: 'RW', line: 'FW', x: 80, y: 24 },
    ],
  },
} satisfies Partial<Record<FormationId, FormationConfig>>;

const compactStrikers = { ...twoStrikers, x: [37, 63] } as const;
const pivots = { line: 'MF', roles: ['DM', 'DM'], x: [35, 65], y: 56 } as const;
const tens = { line: 'MF', roles: ['AM', 'AM'], x: [32, 68], y: 35 } as const;
const frontThree = { line: 'FW', roles: ['LW', 'ST', 'RW'], x: [18, 50, 82], y: 18 } as const;
const backFive = { line: 'DF', roles: ['LWB', 'CB', 'CB', 'CB', 'RWB'], x: [13, 31, 50, 69, 87], y: 70 } as const;
const midfieldFour = { line: 'MF', roles: ['LM', 'CM', 'CM', 'RM'], x: [15, 37, 63, 85], y: 47 } as const;
const insideForwards = { line: 'FW', roles: ['CF', 'CF'], x: [34, 66], y: 29 } as const;
const wingPair = { line: 'FW', roles: ['LW', 'RW'], x: [13, 87], y: 19 } as const;
const oldBackThree = { line: 'DF', roles: ['LB', 'CB', 'RB'], x: [24, 50, 76], y: 72 } as const;

export const FORMATIONS: Record<FormationId, FormationConfig> = {
  ...LEGACY_FORMATIONS,
  '4-2-2-2': formationRows('4-2-2-2', [keeper, backFour, pivots, tens, compactStrikers]),
  '4-3-1-2': formationRows('4-3-1-2', [keeper, backFour,
    { line: 'MF', roles: ['CM', 'DM', 'CM'], x: [27, 50, 73], y: [47, 51, 47] },
    { line: 'MF', roles: ['AM'], y: 33 }, compactStrikers]),
  '1-3-3-3': formationRows('1-3-3-3', [keeper, { line: 'DF', roles: ['CB'], y: 75 },
    { line: 'DF', roles: ['LB', 'CB', 'RB'], x: [19, 50, 81], y: 62 },
    { line: 'MF', roles: ['CM', 'DM', 'CM'], x: [27, 50, 73], y: 44 }, frontThree]),
  '2-3-2-3': formationRows('2-3-2-3', [keeper, { line: 'DF', roles: ['LB', 'RB'], x: [32, 68], y: 71 },
    { line: 'MF', roles: ['CM', 'DM', 'CM'], x: [23, 50, 77], y: 53 }, tens, frontThree]),
  '2-3-5': formationRows('2-3-5', [keeper, { line: 'DF', roles: ['LB', 'RB'], x: [32, 68], y: 71 },
    { line: 'MF', roles: ['CM', 'DM', 'CM'], x: [23, 50, 77], y: 50 }, insideForwards, wingPair, striker]),
  '3-2-1-4': formationRows('3-2-1-4', [keeper, backThree, pivots, { line: 'MF', roles: ['AM'], y: 38 },
    { line: 'FW', roles: ['LW', 'ST', 'ST', 'RW'], x: [13, 37, 63, 87], y: 18 }]),
  '3-2-2-3': formationRows('3-2-2-3', [keeper, oldBackThree, pivots, tens, frontThree]),
  '3-2-4-1': formationRows('3-2-4-1', [keeper, backThree, pivots,
    { line: 'MF', roles: ['LM', 'AM', 'AM', 'RM'], x: [13, 37, 63, 87], y: 34 }, striker]),
  '3-2-5': formationRows('3-2-5', [keeper,
    { ...oldBackThree, y: [71, 73, 71] },
    { ...pivots, x: [33, 67], y: 55 },
    { ...insideForwards, x: [33, 67], y: 38 },
    { ...wingPair, x: [14, 86], y: 28 },
    { ...striker, y: 22 },
  ]),
  '3-4-1-2': formationRows('3-4-1-2', [keeper, backThree, midfieldFour, { line: 'MF', roles: ['AM'], y: 32 }, compactStrikers]),
  '3-5-1-1': formationRows('3-5-1-1', [keeper, backThree, { line: 'MF', roles: ['DM'], y: 58 },
    midfieldFour, { line: 'FW', roles: ['CF'], y: 31 }, striker]),
  '4-1-2-1-2': formationRows('4-1-2-1-2', [keeper, backFour, { line: 'MF', roles: ['DM'], y: 57 },
    { line: 'MF', roles: ['CM', 'CM'], x: [29, 71], y: 46 }, { line: 'MF', roles: ['AM'], y: 33 }, compactStrikers]),
  '4-1-3-2': formationRows('4-1-3-2', [keeper, backFour, { line: 'MF', roles: ['DM'], y: 56 },
    { line: 'MF', roles: ['LM', 'CM', 'RM'], x: [18, 50, 82], y: 39 }, compactStrikers]),
  '4-4-1-1': formationRows('4-4-1-1', [keeper, backFour, midfieldFour, { line: 'FW', roles: ['CF'], y: 32 }, striker]),
  '4-6-0': formationRows('4-6-0', [keeper, backFour, pivots,
    { line: 'MF', roles: ['LM', 'RM'], x: [17, 83], y: 38 }, { line: 'MF', roles: ['AM', 'AM'], x: [36, 64], y: 24 }]),
  '5-2-3': formationRows('5-2-3', [keeper, backFive, { line: 'MF', roles: ['DM', 'CM'], x: [36, 64], y: 49 }, frontThree]),
};

export const FORMATION_LIST: FormationId[] = [
  '4-3-3',
  '4-4-2',
  '4-2-3-1',
  '4-2-4',
  '3-5-2',
  '5-3-2',
  '4-5-1',
  '3-4-3', '4-1-4-1', '4-3-1-2', '4-2-2-2', '5-4-1', '3-4-2-1', '3-3-1-3', '4-3-2-1',
  '1-3-3-3', '2-3-2-3', '2-3-5', '3-2-1-4', '3-2-2-3', '3-2-4-1', '3-2-5',
  '3-4-1-2', '3-5-1-1', '4-1-2-1-2', '4-1-3-2', '4-4-1-1', '4-6-0', '5-2-3',
];

export const TACTICAL_STYLES: Array<{
  id: TacticalStyle;
  labelKey: string;
  hint: string;
}> = [
  { id: 'ultra_defensive', labelKey: 'style.ultra_defensive', hint: 'Deepest lines and selective counters' },
  { id: 'defensive', labelKey: 'style.defensive', hint: 'Low block · +DEF / Counter' },
  { id: 'balanced', labelKey: 'style.balanced', hint: 'Adaptive · Neutral lines' },
  { id: 'attacking', labelKey: 'style.attacking', hint: 'High press · +ATK / Risk' },
  { id: 'ultra_attacking', labelKey: 'style.ultra_attacking', hint: 'Maximum pressure and exposure' },
];

export const DIFFICULTY_MODES: Array<{
  id: DifficultyMode;
  labelKey: string;
  hint: string;
}> = [
  { id: 'classic', labelKey: 'difficulty.classic', hint: 'Show OVR, stats & chemistry' },
  { id: 'from_memory', labelKey: 'difficulty.fromMemory', hint: 'Hide OVR until kickoff' },
];

export const LANGUAGES: Array<{ code: LanguageCode; label: string; nativeName: string }> = [
  { code: 'en', label: 'EN', nativeName: 'English' },
  { code: 'pt', label: 'PT', nativeName: 'Português' },
  { code: 'es', label: 'ES', nativeName: 'Español' },
  { code: 'fr', label: 'FR', nativeName: 'Français' },
  { code: 'it', label: 'IT', nativeName: 'Italiano' },
  { code: 'de', label: 'DE', nativeName: 'Deutsch' },
  { code: 'pl', label: 'PL', nativeName: 'Polski' },
  { code: 'tr', label: 'TR', nativeName: 'Türkçe' },
];

export const TEAM_PALETTES: Record<string, { primary: string; secondary: string; text: string }> = {
  RMA: { primary: '#FEBE10', secondary: '#00529F', text: '#0B1B3A' },
  BAR: { primary: '#A50044', secondary: '#004D98', text: '#FFFFFF' },
  BAY: { primary: '#DC052D', secondary: '#0066B2', text: '#FFFFFF' },
  MIL: { primary: '#FB090B', secondary: '#111111', text: '#FFFFFF' },
  INT: { primary: '#010E80', secondary: '#101010', text: '#FFFFFF' },
  LIV: { primary: '#C8102E', secondary: '#00B2A9', text: '#FFFFFF' },
  MUN: { primary: '#DA291C', secondary: '#FBE122', text: '#FFFFFF' },
  MCI: { primary: '#6CABDD', secondary: '#1C2C5B', text: '#0A1628' },
  AJX: { primary: '#D2122E', secondary: '#FFFFFF', text: '#FFFFFF' },
  CHE: { primary: '#034694', secondary: '#DBA111', text: '#FFFFFF' },
  PSG: { primary: '#004170', secondary: '#DA291C', text: '#FFFFFF' },
  LEV: { primary: '#E32221', secondary: '#111111', text: '#FFFFFF' },
  B04: { primary: '#E32221', secondary: '#111111', text: '#FFFFFF' },
  BRA: { primary: '#FFDF00', secondary: '#009C3B', text: '#002776' },
  ARG: { primary: '#75AADB', secondary: '#FFFFFF', text: '#0B1E33' },
  FRA: { primary: '#002395', secondary: '#ED2939', text: '#FFFFFF' },
  DEU: { primary: '#18181B', secondary: '#DD0000', text: '#FFCE00' },
  ITA: { primary: '#0066B2', secondary: '#FFFFFF', text: '#FFFFFF' },
  ESP: { primary: '#AA151B', secondary: '#F1BF00', text: '#FFFFFF' },
  NLD: { primary: '#F36C21', secondary: '#FFFFFF', text: '#111111' },
  HUN: { primary: '#CD2A3E', secondary: '#436F4D', text: '#FFFFFF' },
  ENG: { primary: '#CF081F', secondary: '#FFFFFF', text: '#FFFFFF' },
  HRV: { primary: '#FF0000', secondary: '#171796', text: '#FFFFFF' },
  MAR: { primary: '#C1272D', secondary: '#006233', text: '#FFFFFF' },
};
