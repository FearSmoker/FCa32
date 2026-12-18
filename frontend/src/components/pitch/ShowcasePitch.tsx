import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FORMATIONS } from '../../config/brand';
import type { ActiveSlotChemistryEdge, CompetitionCode, DraftCard, DraftSlotAssignment, FormationId } from '../../types/game';
import { TacticalPitch } from './TacticalPitch';

type Point = { x: number; y: number };
type Anchor = Point & { key: string };

// The supplied landscape layouts, ordered by the app's formation slots.
const landscapeAnchors: Partial<Record<FormationId, ReadonlyArray<readonly [number, number]>>> = {
  '4-3-3': [[11.2, 48], [31, 15.5], [24.4, 33.2], [23, 66.2], [29.8, 92], [40, 49],
    [52.4, 27.8], [55.8, 74.2], [69.2, 17], [81.4, 45.2], [75.5, 86.2]],
  '4-4-2': [[11, 48.5], [28.5, 14.5], [25, 35.5], [25, 65.5], [28.5, 89.5], [50, 15.5],
    [46.5, 37], [46.5, 66], [53, 88], [76.5, 34], [76.5, 69]],
};

// Depth from our goal, then width across the pitch. Use these compact layouts in both orientations.
const compactAnchors: typeof landscapeAnchors = {
  '3-5-2': [[12, 50], [29, 24], [27, 50], [29, 76], [56, 14], [46, 34],
    [46, 66], [59, 50], [56, 86], [74, 34], [74, 66]],
  '3-2-5': [[12, 50], [29, 24], [27, 50], [29, 76], [45, 33], [45, 67],
    [62, 33], [62, 67], [72, 14], [72, 86], [78, 50]],
};

const landscapeQuery = '(min-width: 760px)';
const formationGlideDuration = 720;

function subscribeToLandscape(onChange: () => void) {
  const media = matchMedia(landscapeQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function getStartingAnchors(previous: Anchor[], target: Anchor[]): Anchor[] {
  const occupied = new Map(previous.map(anchor => [anchor.key, anchor]));
  const nextPlayers = new Set(target.map(anchor => anchor.key));
  const vacated = previous.filter(anchor => !nextPlayers.has(anchor.key));

  return target.map(anchor => {
    const current = occupied.get(anchor.key);
    if (current) return current;
    // Give each incoming sticker the closest spot vacated by an outgoing player.
    let nearest = -1;
    let bestDistance = Infinity;
    for (const [index, position] of vacated.entries()) {
      const distance = Math.hypot(position.x - anchor.x, position.y - anchor.y);
      if (distance < bestDistance) {
        nearest = index;
        bestDistance = distance;
      }
    }
    if (nearest < 0) return anchor;
    const [position] = vacated.splice(nearest, 1);
    return { ...position, key: anchor.key };
  });
}

function useFormationGlide(target: Anchor[], landscape: boolean) {
  const [positions, setPositions] = useState(target);
  const lastFrame = useRef(target);
  const lastOrientation = useRef(landscape);

  useLayoutEffect(() => {
    const changedOrientation = lastOrientation.current !== landscape;
    lastOrientation.current = landscape;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');

    function paint(next: Anchor[]) {
      lastFrame.current = next;
      setPositions(next);
    }

    if (changedOrientation || motion.matches) {
      paint(target);
      return;
    }

    const start = getStartingAnchors(lastFrame.current, target);
    if (start.every((point, i) => point.x === target[i].x && point.y === target[i].y)) {
      paint(target);
      return;
    }

    paint(start);
    let startedAt: number | undefined;
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      startedAt ??= now;
      const progress = Math.min(1, (now - startedAt) / formationGlideDuration);
      if (progress === 1 || motion.matches) {
        paint(target);
        return;
      }
      const eased = progress * progress * (3 - 2 * progress);
      paint(target.map((anchor, i) => ({
        key: anchor.key,
        x: start[i].x + (anchor.x - start[i].x) * eased,
        y: start[i].y + (anchor.y - start[i].y) * eased,
      })));
      frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
  }, [target, landscape]);

  return positions;
}

export function ShowcasePitch({ competition, formation, slots, edges, team, selectedCard, onPlayerClick }: {
  competition: CompetitionCode;
  formation: FormationId;
  slots: DraftSlotAssignment[];
  edges: ActiveSlotChemistryEdge[];
  team: string;
  selectedCard: DraftCard | null;
  onPlayerClick: (card: DraftCard) => void;
}) {
  const landscape = useSyncExternalStore(subscribeToLandscape, () => matchMedia(landscapeQuery).matches);
  const target = useMemo(() => {
    const cards = new Map(slots.map(slot => [slot.slotIndex, slot.card]));
    return FORMATIONS[formation].slots.map(spec => {
      const reference = compactAnchors[formation]?.[spec.slotIndex] ?? (landscape ? landscapeAnchors[formation]?.[spec.slotIndex] : undefined);
      // The chemistry layer uses portrait coordinates and rotates with the pitch on desktop.
      const point = reference ? { x: reference[1], y: 100 - reference[0] } : spec;
      return { x: point.x, y: point.y, key: cards.get(spec.slotIndex)?.card_id ?? `slot:${spec.slotIndex}` };
    });
  }, [formation, landscape, slots]);
  const positions = useFormationGlide(target, landscape);
  const selectedSlot = selectedCard ? slots.find(slot => slot.card?.card_id === selectedCard.card_id)?.slotIndex : undefined;

  return <TacticalPitch competition={competition} formation={formation} slots={slots} activeEdges={edges}
    compact layout="showcase" showcasePositions={positions} selectedSlotIndex={selectedSlot ?? null} pitchLabel={team}
    onSlotClick={(_, card) => { if (card) onPlayerClick(card); }} />;
}
