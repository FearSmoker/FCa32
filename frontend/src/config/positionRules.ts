import type { DraftCard, DraftSlotAssignment } from '../types/game';

type PlayerRoles = Pick<DraftCard, 'position' | 'positions'>;
type SlotRole = Pick<DraftSlotAssignment, 'line' | 'role'>;

export const slotPositions = (role: SlotRole['role']): SlotRole['role'][] => role === 'CF' ? ['CF', 'ST', 'AM'] : [role];

export function playsRole(card: PlayerRoles, slot: SlotRole): boolean {
  const roles = card.positions;
  if (!roles?.length) return card.position === slot.line;
  return roles.includes(slot.role) || (slot.role === 'CF' && (roles.includes('ST') || roles.includes('AM')));
}

export function canMovePlayer(from: DraftSlotAssignment, to: DraftSlotAssignment): boolean {
  return from.slotIndex !== to.slotIndex && from.card !== null && playsRole(from.card, to)
    && (to.card === null || playsRole(to.card, from));
}
