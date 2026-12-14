import type { ChemistryResult } from './chemistry.ts';
import type { ActiveSlotChemistryEdge, DraftCard, DraftSlotAssignment } from '../types/game.ts';

export const CHEMISTRY_LINE_STYLES = {
  edition: { label: 'Full pair', color: '#facc15', dash: undefined, width: 2.8 },
  career: { label: 'Partial pair · Career teammates', color: '#5eead4', dash: '5 4', width: 2 },
  nationAndClub: { label: 'Shared nationality and club', color: '#c4b5fd', dash: '7 3 2 3', width: 1.7 },
  nation: { label: 'Shared nationality', color: '#7dd3fc', dash: '2 4', width: 1.7 },
  club: { label: 'Same club in different seasons', color: '#fda4af', dash: '8 4', width: 1.7 },
};

export function describeDraftChemistry(slots: DraftSlotAssignment[], historicalEdges: ActiveSlotChemistryEdge[],
  chemistry: ChemistryResult, identifyPlayer = (card: DraftCard) => card.player_id) {
  const slotByPlayer = new Map<string, { slotIndex: number; playerId: string }>();
  for (const { slotIndex, card } of slots) {
    if (!card) continue;
    const id = identifyPlayer(card);
    if (!slotByPlayer.has(id)) slotByPlayer.set(id, { slotIndex, playerId: card.player_id });
  }
  const pairKey = (a: number, b: number) => `${Math.min(a, b)}:${Math.max(a, b)}`;
  const drawn = new Set(historicalEdges.map(edge => pairKey(edge.fromSlotIndex, edge.toSlotIndex)));
  const supplementalEdges: ActiveSlotChemistryEdge[] = [];
  for (const link of chemistry.pairLinks) {
    const from = slotByPlayer.get(link.playerA);
    const to = slotByPlayer.get(link.playerB);
    const tier = link.sharedSquad ? 'career' : chemistry.realSquadId === null ? link.partialKind : undefined;
    if (!from || !to || !tier || drawn.has(pairKey(from.slotIndex, to.slotIndex))) continue;
    supplementalEdges.push({ fromSlotIndex: from.slotIndex, toSlotIndex: to.slotIndex,
      fromPlayerId: from.playerId, toPlayerId: to.playerId, sharedMatches: 0, tier });
  }
  const { scenario, base, squadBonus, partialBonus, max, largestCore, linkedPairs, totalPairs, partialPairs } = chemistry;
  return {
    activeEdges: [...supplementalEdges, ...historicalEdges],
    chemistryBreakdown: { scenario, base, squadBonus, partialBonus, max, largestCore, linkedPairs, totalPairs, partialPairs },
  };
}
