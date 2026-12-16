// Solve in CSS pixels. A metre of pitch can span very different distances on
// the two axes, especially when the phone rotates. No device-pixel rounding.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function spacePlayers(pitch, targets = false) {
  const { allPlayers, ball, playerRadius, playerSpacing, scaleX, scaleY, activeEvent } = pitch;
  const penalty = activeEvent?.data.penalty;
  const taker = penalty && activeEvent.data.attacker;
  const keeper = penalty && activeEvent.data.oppGK;
  const top = activeEvent?.team === 'home';
  const margin = targets ? playerRadius * .46 : 0;
  for (const p of allPlayers) {
    if (p.sentOff && p.walkOffAlpha <= .02) continue;
    const carrying = p === ball.carrier || p === ball.flight?.toPlayer;
    // Preserve room for the touch at the player's feet, badges and diving gloves.
    const extra = Math.max(carrying ? pitch.ballRadius * 1.6 : 0, p.line === 'GK' ? playerRadius * .55 : 0,
      p.yellowCards ? 2 : 0);
    p.clearance = playerSpacing / 2 + margin + extra;
    p.weight = p === keeper || p === taker ? 0 : p.sentOff || p.diveTimer > 0 ? .1 : carrying ? .32 : 1;
    p.minY = 2;
    p.maxY = 98;
    if (penalty && p !== keeper && p !== taker) {
      // Leave the penalty area and run-up clear even at the narrowest width.
      const hold = 18 + (playerRadius + 4) / scaleY;
      if (top) p.minY = hold;
      else p.maxY = 100 - hold;
    }
    p.layoutX = clamp(targets ? p.tx : p.x, 3, 97);
    p.layoutY = clamp(targets ? p.ty : p.y, p.minY, p.maxY);
  }

  // Project destinations first to keep runners from chasing the same space.
  // On actual positions, iterate only while contacts remain (typically one
  // pass). A cut, a resize or a new lineup may have several coincident rows.
  const limit = targets ? 3 : 96;
  for (let pass = 0; pass < limit; pass++) {
    let moved = false;
    for (let i = 0; i < allPlayers.length; i++) {
      const a = allPlayers[i];
      if (a.sentOff && a.walkOffAlpha <= .02) continue;
      for (let j = i + 1; j < allPlayers.length; j++) {
        const b = allPlayers[j];
        if (b.sentOff && b.walkOffAlpha <= .02) continue;
        const gap = a.clearance + b.clearance;
        let dx = (b.layoutX - a.layoutX) * scaleX;
        if (Math.abs(dx) >= gap) continue;
        let dy = (b.layoutY - a.layoutY) * scaleY;
        const square = dx * dx + dy * dy;
        if (square >= (gap - .04) ** 2 || a.weight + b.weight === 0) continue;

        const distance = Math.sqrt(square);
        if (distance < .01 || (pass >= 4 && distance < gap * .75)) {
          // Coincident slots and a line pinned against a boundary have no
          // useful separating normal. Break the tie in a stable direction.
          const angle = (i * 5 + j * 13) * 2.4;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
        } else {
          dx /= distance;
          dy /= distance;
        }
        const push = (gap - distance) / (a.weight + b.weight);
        const x = dx * push / scaleX, y = dy * push / scaleY;
        a.layoutX = clamp(a.layoutX - x * a.weight, 3, 97);
        a.layoutY = clamp(a.layoutY - y * a.weight, a.minY, a.maxY);
        b.layoutX = clamp(b.layoutX + x * b.weight, 3, 97);
        b.layoutY = clamp(b.layoutY + y * b.weight, b.minY, b.maxY);
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const p of allPlayers) {
    if (p.sentOff && p.walkOffAlpha <= .02) continue;
    if (targets) {
      p.goalX = p.layoutX;
      p.goalY = p.layoutY;
    } else {
      p.x = p.layoutX;
      p.y = p.layoutY;
    }
  }
}

// Steer into a passing lane before contact. Closest approach along relative
// velocity catches crossing runs that a single fixed look-ahead can miss.
export function steerPlayers(pitch, dt, sceneDt) {
  const { allPlayers, scaleX, scaleY } = pitch;
  spacePlayers(pitch, true);
  const horizon = .28;
  for (const p of allPlayers) {
    if (p.sentOff) continue;
    const x = p.goalX - p.x, y = p.goalY - p.y;
    const speed = p.diveTimer > 0 ? 36 : 18 * p.profile.counterSpeed;
    const gain = Math.min(p.diveTimer > 0 ? 8 : 3.25, speed / Math.max(.01, Math.hypot(x, y)));
    p.nextVX = x * gain;
    p.nextVY = y * gain;
    p.avoidX = p.avoidY = 0;
  }
  for (let i = 0; i < allPlayers.length; i++) {
    const a = allPlayers[i];
    if (a.sentOff) continue;
    for (let j = i + 1; j < allPlayers.length; j++) {
      const b = allPlayers[j];
      if (b.sentOff) continue;
      const dx = (b.x - a.x) * scaleX, dy = (b.y - a.y) * scaleY;
      const vx = (b.nextVX - a.nextVX) * scaleX, vy = (b.nextVY - a.nextVY) * scaleY;
      const closing = -(dx * vx + dy * vy);
      if (closing <= 0) continue;
      const vv = vx * vx + vy * vy;
      const t = Math.min(horizon, closing / vv);
      const gap = a.clearance + b.clearance;
      const x = dx + vx * t, y = dy + vy * t;
      const separation = x * x + y * y;
      if (separation >= gap * gap) continue;
      // Equal and opposite lateral corrections. In a head-on run use a
      // consistent passing side, rather than stopping both players dead.
      const side = dx * vy - dy * vx < 0 ? -1 : 1;
      const push = side * (gap - Math.sqrt(separation)) * 2.4 / Math.sqrt(vv);
      a.avoidX -= vy * push;
      a.avoidY += vx * push;
      b.avoidX += vy * push;
      b.avoidY -= vx * push;
    }
  }
  for (const p of allPlayers) {
    if (p.sentOff) continue;
    const step = p === pitch.activeEvent?.data.oppGK ? sceneDt : dt;
    const blend = 1 - Math.exp((p.diveTimer > 0 ? -16 : -10) * step);
    p.vx += (p.nextVX + clamp(p.avoidX * p.weight / scaleX, -7, 7) - p.vx) * blend;
    p.vy += (p.nextVY + clamp(p.avoidY * p.weight / scaleY, -7, 7) - p.vy) * blend;
    p.x += p.vx * step;
    p.y += p.vy * step;
  }
  spacePlayers(pitch);
}
