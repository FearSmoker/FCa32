import { isNationalCup } from '../../config/brand';
import React, { useId } from 'react';
import { FORMATIONS } from '../../config/brand';
import { CHEMISTRY_LINE_STYLES } from '../../config/chemistryDisplay';
import type {
  ActiveSlotChemistryEdge,
  CompetitionCode,
  DifficultyMode,
  FormationId,
  PitchCard,
} from '../../types/game';

interface TacticalPitchProps<Card extends PitchCard> {
  competition: CompetitionCode;
  formation: FormationId;
  slots: Array<{ slotIndex: number; card: Card | null }>;
  difficulty?: DifficultyMode;
  activeEdges?: ActiveSlotChemistryEdge[];
  eligibleSlotIndices?: number[];
  moveTargetIndices?: number[];
  selectedSlotIndex?: number | null;
  onSlotClick?: (slotIndex: number, currentCard: Card | null) => void;
  compact?: boolean;
  showRatingBadge?: boolean;
  animatedSlotIndices?: number[];
  pitchLabel?: string;
  layout?: 'showcase';
}

const surnameParticles = new Set(['di', 'de', 'da', 'do', 'dos', 'das', 'van', 'von', 'del', 'la', 'el', 'mac']);
const displayNames = new Set(['Lamine Yamal', 'Vinícius Júnior', 'Carlos Alberto']);

function getSurname(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 1 || displayNames.has(fullName)) return fullName;
  if (parts[0].length <= 3 && parts.length === 2) return fullName;
  let start = parts.length - 1;
  while (start > 0 && surnameParticles.has(parts[start - 1].toLowerCase())) start -= 1;
  return parts.slice(start).join(' ');
}

export function TacticalPitch<Card extends PitchCard>({
  competition,
  formation,
  slots,
  difficulty = 'classic',
  activeEdges = [],
  eligibleSlotIndices = [],
  moveTargetIndices = [],
  selectedSlotIndex = null,
  onSlotClick,
  compact = false,
  showRatingBadge = !compact,
  animatedSlotIndices = [],
  pitchLabel = 'Tactical Formation Pitch',
  layout,
}: TacticalPitchProps<Card>) {
  const floodlightId = useId();
  const formConfig = FORMATIONS[formation];
  const hideRatings = difficulty === 'from_memory';
  const eligibleSet = new Set(eligibleSlotIndices);
  const moveTargets = new Set(moveTargetIndices);
  const SlotMarker = onSlotClick ? 'button' : 'div';

  return (
    <div
      className="pitch-board"
      data-layout={layout ?? 'tactical'}
      role="region"
      aria-label={`${pitchLabel} (${formation})`}
    >
      <span className="pitch-front-face" aria-hidden="true" />
      {/* The markings and all chemistry tiers share the same playing surface. */}
      <svg
        className="pitch-markings"
        viewBox="0 0 300 300"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <g className="pitch-orientation"><g transform="scale(1 .74074074)">
        <defs>
          <radialGradient id={floodlightId} cx="50%" cy="40%" r="70%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.12)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.22)" />
          </radialGradient>
        </defs>
        <rect x="0" y="0" width="300" height="405" fill={`url(#${floodlightId})`} />

        {/* Outer touchline & goal lines */}
        <rect
          x="10"
          y="10"
          width="280"
          height="385"
          fill="none"
          stroke="rgba(255,255,255,0.42)"
          strokeWidth="1.6"
        />

        {/* Halfway line & center circle */}
        <line
          x1="10"
          y1="202.5"
          x2="290"
          y2="202.5"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />
        <circle
          cx="150"
          cy="202.5"
          r="38"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />
        <circle cx="150" cy="202.5" r="2.6" fill="rgba(255,255,255,0.6)" />

        {/* Top Penalty Area (Attacking Goal) */}
        <rect
          x="74"
          y="10"
          width="152"
          height="58"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />
        <rect
          x="110"
          y="10"
          width="80"
          height="22"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />
        <circle cx="150" cy="48" r="2.2" fill="rgba(255,255,255,0.6)" />
        <path
          d="M 118 68 A 36 36 0 0 0 182 68"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />

        {/* Bottom Penalty Area (Defending / GK) */}
        <rect
          x="74"
          y="337"
          width="152"
          height="58"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />
        <rect
          x="110"
          y="373"
          width="80"
          height="22"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />
        <circle cx="150" cy="357" r="2.2" fill="rgba(255,255,255,0.6)" />
        <path
          d="M 118 337 A 36 36 0 0 1 182 337"
          fill="none"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.4"
        />

        {/* Corner arcs */}
        <path d="M 10 18 A 8 8 0 0 0 18 10" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.3" />
        <path d="M 282 10 A 8 8 0 0 0 290 18" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.3" />
        <path d="M 10 387 A 8 8 0 0 1 18 395" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.3" />
        <path d="M 282 395 A 8 8 0 0 1 290 387" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.3" />

        {/* Chemistry links between drafted players */}
        {activeEdges.map((edge) => {
          const fromSpec = formConfig.slots[edge.fromSlotIndex];
          const toSpec = formConfig.slots[edge.toSlotIndex];
          if (!fromSpec || !toSpec) return null;
          const x1 = (fromSpec.x / 100) * 300;
          const y1 = (fromSpec.y / 100) * 405;
          const x2 = (toSpec.x / 100) * 300;
          const y2 = (toSpec.y / 100) * 405;
          const style = CHEMISTRY_LINE_STYLES[edge.tier];
          return (
            <line
              key={`${edge.fromSlotIndex}-${edge.toSlotIndex}`}
              data-chemistry-link={edge.tier}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={layout === 'showcase' ? '#28efb8' : style.color}
              strokeWidth={style.width}
              strokeOpacity="0.82"
              strokeDasharray={style.dash}
            />
          );
        })}
        </g></g>
      </svg>

      {/* 11 Interactive Position Nodes */}
      {formConfig.slots.map((spec) => {
        const assignment = slots.find((s) => s.slotIndex === spec.slotIndex);
        const card = assignment?.card ?? null;
        const isEligible = !card && eligibleSet.has(spec.slotIndex);
        const isMoveTarget = moveTargets.has(spec.slotIndex);
        const isSelected = selectedSlotIndex === spec.slotIndex;
        const shirt = card?.shirt_numbers?.[0];
        const rating = hideRatings ? undefined : card?.ovr;
        const arriving = card && animatedSlotIndices.includes(spec.slotIndex);
        const nameWidth = formConfig.slots.reduce((width, neighbor) => {
          if (neighbor === spec || Math.abs(neighbor.y - spec.y) > 5) return width;
          return Math.min(width, Math.abs(neighbor.x - spec.x) - 1.5);
        }, Math.min(27, spec.x * 2 - 4, (100 - spec.x) * 2 - 4));
        // A portrait pitch leaves less room under a player in stacked lines.
        // Give the name the clear side of its card in those formations.
        let portraitLabel: 'above' | 'left' | 'right' | undefined;
        let landscapeLabel: 'left' | 'right' | undefined;
        {
          const close = formConfig.slots.filter(neighbor =>
            Math.abs(neighbor.x - spec.x) < nameWidth / 2 + 5 && Math.abs(neighbor.y - spec.y) < 16);
          if (close.some(neighbor => neighbor.y > spec.y)) {
            portraitLabel = close.some(neighbor => neighbor.y < spec.y) ? (spec.x < 50 ? 'right' : 'left') : 'above';
          }
          if (formConfig.slots.filter(neighbor => Math.abs(neighbor.y - spec.y) < 2).length >= 5) {
            landscapeLabel = spec.y >= 50 ? 'left' : 'right';
          }
        }

        const buttonLabel = card
          ? `${spec.role}: ${card.player_name} (${card.team_code} ${card.edition})${rating === undefined ? '' : `, OVR ${rating}`}`
          : `Empty ${spec.role} slot${isEligible ? ' — compatible with selected player' : ''}`;

        return (
          <div
            key={spec.slotIndex}
            className="pitch-node-wrapper"
            data-place={isEligible || undefined}
            style={{ '--slot-x': `${spec.x}%`, '--slot-y': `${spec.y}%`, '--pitch-name-width': `${nameWidth}cqi` } as React.CSSProperties}
          >
            <SlotMarker
              type={onSlotClick ? 'button' : undefined}
              role={onSlotClick ? undefined : 'img'}
              className={[
                'pitch-slot-btn',
                card ? 'is-filled' : '',
                !hideRatings && card?.legend ? 'legend-card' : '',
                isEligible ? 'is-eligible' : '',
                isMoveTarget ? 'is-move-target' : '',
                isSelected ? 'is-active-slot' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-label={isMoveTarget ? `${buttonLabel} — ${card ? 'swap' : 'move'} selected player here` : buttonLabel}
              aria-pressed={onSlotClick ? isSelected : undefined}
              title={onSlotClick ? undefined : buttonLabel}
              data-team={card?.team_code}
              data-role={spec.role}
              onClick={onSlotClick ? () => onSlotClick(spec.slotIndex, card) : undefined}
            >
              {card ? (
                <>
                  {arriving && <span key={`arrival:${card.card_id}`} className="pitch-pick-ring" aria-hidden="true" />}
                  <span key={card.card_id} className={`shirt-token tabular-nums${arriving ? ' pitch-pick-mark' : ''}`}>
                    <svg viewBox="0 0 48 48" aria-hidden="true">
                      <path className="shirt-body" d="M15 6l5-2c1 5 7 5 8 0l5 2 14 8-5 12-7-3v23H13V23l-7 3-5-12z" />
                      <path className="shirt-trim" d="M20 4c1 5 7 5 8 0l3 1c-2 8-12 8-14 0zM5 23l8-3v3l-7 3zm38 0-8-3v3l7 3z" />
                    </svg>
                    <span>{shirt ?? spec.role}</span>
                  </span>
                  {showRatingBadge && rating !== undefined && (
                    <span className="pitch-ovr-tag" aria-hidden="true">
                      {rating}
                    </span>
                  )}
                </>
              ) : (
                <span>{spec.role}{isEligible && <small className="slot-place-hint">Place here</small>}</span>
              )}
            </SlotMarker>

            {card && (
              <div
                key={card.card_id}
                className={arriving ? 'pitch-name-plate pitch-pick-name' : 'pitch-name-plate'}
                data-portrait-label={portraitLabel}
                data-landscape-label={landscapeLabel}
                style={{
                  borderColor:
                    isNationalCup(competition)
                      ? 'rgba(250, 204, 21, 0.45)'
                      : 'rgba(147, 197, 253, 0.45)',
                }}
              >
                {getSurname(card.player_name)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
