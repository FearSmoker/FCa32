import { FORMATIONS } from './brand.ts';
import { playsRole } from './positionRules.ts';
import type { DraftCard, DraftSlotAssignment, FormationId } from '../types/game';

export function buildShowcaseLineup(cards: DraftCard[], formation: FormationId): DraftSlotAssignment[] | null {
  const slots = FORMATIONS[formation].slots;
  const ranked = [...cards].sort((a, b) =>
    b.starts - a.starts || b.minutes_played - a.minutes_played || b.ovr - a.ovr);
  const selected = new Map<number, DraftCard>();
  const assigned = new Set<string>();

  // Find a new role for a starter only when it opens a slot for the next player.
  // A flexible backup can fill a vacancy without displacing a higher-ranked starter.
  function place(card: DraftCard, tried: Set<number>): boolean {
    const eligible = slots.filter(slot => playsRole(card, slot));
    for (const slot of eligible.sort((a, b) => Number(selected.has(a.slotIndex)) - Number(selected.has(b.slotIndex)))) {
      if (tried.has(slot.slotIndex)) continue;
      tried.add(slot.slotIndex);
      const previous = selected.get(slot.slotIndex);
      if (!previous || place(previous, tried)) {
        selected.set(slot.slotIndex, card);
        return true;
      }
    }
    return false;
  }

  for (const card of ranked) {
    if (!assigned.has(card.player_id) && place(card, new Set())) assigned.add(card.player_id);
    if (selected.size === slots.length) {
      return slots.map((slot, i) => ({ ...slot, card: selected.get(slot.slotIndex)!, pickOrder: i + 1 }));
    }
  }
  return null;
}
