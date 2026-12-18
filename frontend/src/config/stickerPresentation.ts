import { COMPETITIONS_META, getCupChallenge, isNationalCup, TEAM_PALETTES } from './brand';
import { formatMatchRecord } from './matchResult';
import type { StickerLineupCard, TournamentSticker } from '../types/game';

export function stickerPresentation(sticker: TournamentSticker) {
  const isLeague = Boolean(sticker.leagueName || sticker.leagueId || sticker.season);
  const campaign = sticker.leagueName ?? COMPETITIONS_META[sticker.competition].shortName;
  const date = new Date(sticker.createdAt);
  const earned = Number.isFinite(date.getTime())
    ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const rank = sticker.finalLeaguePosition;
  const title = sticker.isChampion && sticker.competition === 'worldcup' && !isLeague ? 'World champions'
    : !isLeague && sticker.finishLabel && !sticker.isChampion ? 'Tournament complete' : sticker.outcomeHeadline;
  const leader = sticker.goldenBootLeader;
  return {
    isLeague, campaign, title,
    edition: earned ? `${campaign}, ${earned}` : campaign,
    seed: sticker.seedNumber && sticker.seedNumber > 0 ? `Seed #${sticker.seedNumber}` : '',
    finish: rank ? { label: 'Final rank', value: `#${rank}` }
      : sticker.finishLabel ? { label: 'Final finish', value: sticker.finishLabel } : null,
    challenge: getCupChallenge(sticker),
    record: formatMatchRecord(sticker.wins, sticker.draws, sticker.losses),
    stats: [
      { label: 'Goals for', value: sticker.goalsFor },
      { label: 'Against', value: sticker.goalsAgainst },
      { label: 'Overall', value: sticker.overallRating ?? '—' },
      { label: 'Points', value: sticker.points },
    ],
    goldenBoot: `${leader.playerName}, ${leader.goals} ${leader.goals === 1 ? 'goal' : 'goals'}.`,
    runnersUp: sticker.goldenBootRunnersUp.length
      ? ` Then ${sticker.goldenBootRunnersUp.map(player => `${player.playerName} ${player.goals}`).join(', ')}.` : '',
  };
}

const nationalColors: Record<string, { primary: string; text: string }> = {
  BRA: { primary: '#ffd328', text: '#146432' },
  ARG: { primary: '#7dc8ea', text: '#14274c' },
  FRA: { primary: '#2337a4', text: '#fff' },
  ITA: { primary: '#155dc2', text: '#fff' },
  DEU: { primary: '#e7e4ef', text: '#211333' },
  FRG: { primary: '#e7e4ef', text: '#211333' },
  GER: { primary: '#e7e4ef', text: '#211333' },
  ENG: { primary: '#f1edf4', text: '#302344' },
  URU: { primary: '#75c8eb', text: '#182d55' },
  SWE: { primary: '#ffd842', text: '#193363' },
};

export function stickerShirt(item: StickerLineupCard, competition: TournamentSticker['competition']) {
  if (item.role === 'GK') return { primary: '#282c41', text: '#fff' };
  const code = item.card.team_code.toUpperCase();
  const palette = (isNationalCup(competition) ? nationalColors[code] : undefined) ?? TEAM_PALETTES[code];
  if (palette) return palette;

  // Give teams outside the brand palette a stable, readable sticker accent.
  const hue = [...code].reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 360, 0);
  return { primary: `hsl(${hue} 68% 74%)`, text: '#1c1145' };
}
