import type { DraftCard, DraftSlotAssignment } from '../types/game';

type PlayerRoles = Pick<DraftCard, 'position' | 'positions'>;
type SlotRole = Pick<DraftSlotAssignment, 'line' | 'role'>;

export function playsRole(card: PlayerRoles, slot: SlotRole): boolean {
  return card.positions?.length ? card.positions.includes(slot.role) : card.position === slot.line;
}

export function canMovePlayer(from: DraftSlotAssignment, to: DraftSlotAssignment): boolean {
  return from.slotIndex !== to.slotIndex && from.card !== null && playsRole(from.card, to)
    && (to.card === null || playsRole(to.card, from));
}
