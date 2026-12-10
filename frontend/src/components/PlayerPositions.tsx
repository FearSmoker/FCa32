import type { DraftCard } from '../types/game';

export function PlayerPositions({ card }: { card: Pick<DraftCard, 'positions' | 'position'> }) {
  const positions = card.positions?.length ? card.positions : [card.position];
  return <span className="player-positions" aria-label={positions.join(', ')}>
    {positions.map(position => <span key={position} className="pos-pill">{position}</span>)}
  </span>;
}
