export type MatchScore = { home: number; away: number };
export type MatchResult = 'win' | 'loss' | 'draw';

export function matchResult(score: MatchScore, penalties?: MatchScore): Record<'home' | 'away', MatchResult> {
  // Aggregate describes the tie. These labels describe the individual fixture.
  const difference = score.home - score.away || (penalties ? penalties.home - penalties.away : 0);
  if (difference > 0) return { home: 'win', away: 'loss' };
  if (difference < 0) return { home: 'loss', away: 'win' };
  return { home: 'draw', away: 'draw' };
}
