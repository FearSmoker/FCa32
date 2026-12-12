import { FORMATIONS } from '../config/brand';
import { MINDSET_LABELS, PLAYSTYLES } from '../config/tactics';
import type { FormationId, TacticalStyle } from '../types/game';

const movements: Record<string, { text: string; depth: number; width: number; lines: string }> = {
  ultra_low_block: { text: 'Drop the outfield lines toward the box and narrow the spaces between them.', depth: 15, width: -4, lines: 'DFMFFW' },
  catenaccio: { text: 'Retreat centrally, screen the back line and keep a forward available for the outlet.', depth: 13, width: -6, lines: 'DFMF' },
  low_block: { text: 'Keep the defensive line deep and bring midfield closer to shield the centre.', depth: 10, width: -3, lines: 'DFMF' },
  long_ball_counter: { text: 'Hold the back line and send the forwards long when possession changes.', depth: -15, width: 3, lines: 'FW' },
  mid_block: { text: 'Close passing lanes in the centre while the forwards screen the first pass.', depth: -5, width: -4, lines: 'MFFW' },
  short_ball_counter: { text: 'Move into adjacent spaces for short forward passes after winning the ball.', depth: -9, width: -2, lines: 'MFFW' },
  wide_build_up: { text: 'Spread the fullbacks and wide players to offer an outlet on each side.', depth: -5, width: 11, lines: 'DFMFFW' },
  tiki_taka: { text: 'Create short passing options by drawing midfielders and forwards closer together.', depth: -6, width: -7, lines: 'MFFW' },
  vertical_possession: { text: 'Advance through central lanes with midfield runners supporting the forwards.', depth: -13, width: -3, lines: 'MFFW' },
  wing_play: { text: 'Push the wide players up and stretch the back line before delivering into the box.', depth: -8, width: 12, lines: 'DFMFFW' },
  high_line: { text: 'Move the back line up to compress space behind the midfield press.', depth: -12, width: -2, lines: 'DFMF' },
  gegenpress: { text: 'Send nearby midfielders and forwards toward the ball immediately after losing it.', depth: -12, width: -7, lines: 'MFFW' },
  all_out: { text: 'Commit defenders and midfielders forward to support the front line.', depth: -16, width: 4, lines: 'DFMFFW' },
};

export function TacticsBoard({ formation, style, playstyle }: { formation: FormationId; style: TacticalStyle; playstyle: string }) {
  const movement = movements[playstyle] ?? movements.mid_block;
  const playLabel = PLAYSTYLES[style].find(([id]) => id === playstyle)?.[1] ?? MINDSET_LABELS[style];
  const slots = FORMATIONS[formation].slots;
  return <figure className="tactics-figure">
    <figcaption><strong>{formation} · {playLabel}</strong><span>{movement.text}</span></figcaption>
    <div className="tactics-board" role="img" aria-label={`${formation} tactical diagram with 11 players. ${movement.text}`}>
      <div className="tactics-midline" />
      {slots.map(slot => {
        const dx = Math.sign(slot.x - 50) * movement.width;
        const dy = movement.depth;
        const length = Math.hypot(dx, dy);
        const direction = Math.atan2(dy, dx) * 180 / Math.PI;
        return <div className="tactics-marker" key={slot.slotIndex} style={{ left: `${slot.x}%`, top: `${slot.y}%` }}>
          {movement.lines.includes(slot.line) && <i style={{ width: `${length}cqw`, transform: `rotate(${direction}deg)` }} />}
          <span>{slot.role}</span>
        </div>;
      })}
    </div>
  </figure>;
}
