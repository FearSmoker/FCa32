import { tacticalData as TACTICAL_DATA } from './tacticalData.ts';

const clamp = (value, lower, upper) => Math.max(lower, Math.min(upper, value));

/**
 * ============================================================================
 * TacticalPitchEngine — Zero-Dependency Plug-and-Play 2D Simulation Class
 * ============================================================================
 */
export class TacticalPitchEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    if (!this.ctx) throw new Error("Canvas is unavailable");

    this.config = Object.assign({
      homeFormation: "4-3-3",
      homePlaystyle: "Adaptive Mid Block",
      awayFormation: "4-4-2",
      awayPlaystyle: "Low Block",
      showOverlays: true
    }, options);
    for (const key of ['homePlaystyle', 'awayPlaystyle']) {
      if (!Object.hasOwn(TACTICAL_DATA.playstyles, this.config[key])) this.config[key] = 'mid_block';
    }

    this.random = options.random ?? Math.random;
    // Pitch geometry (updated on resize)
    this.W = 520;
    this.H = 565;
    this.padX = 24;
    this.padY = 28;
    this.fieldW = this.W - 48;
    this.fieldH = this.H - 56;

    // Spring-mesh goal net physics (top = away goal, bottom = home goal)
    this.nets = {
      top: { bulge: 0, vel: 0, impactX: 0.5 },
      bottom: { bulge: 0, vel: 0, impactX: 0.5 }
    };

    // Visual FX particles / rings / cards
    this.fxRings = [];
    this.floatingCards = [];
    this.ballTrail = [];
    this.redVignette = 0;

    // Active scripted event state machine
    this.activeEvent = null;
    this.appliedCards = new Set();

    // Simulation entities
    this.possession = "home";
    this.passCooldown = 0.6;
    this.possessionTime = 0;
    this.ball = {
      x: 50, y: 50, z: 0,
      vx: 0, vy: 0, vz: 0,
      carrier: null,
      inFlight: false,
      flight: null
    };

    this.players = { home: [], away: [] };
    this._initTeams();
    this.pitchLayer = canvas.ownerDocument?.createElement("canvas");
    this.pitchContext = this.pitchLayer?.getContext("2d", { alpha: false });
    this.resize();

  }

  step(dt) {
    if (this.activeEvent) this._updateActiveEvent(dt);
    else this._updateOpenPlay(dt);
    this._computeTeamTargets('home');
    this._computeTeamTargets('away');
    this._stepPhysics(dt);
  }

  setLineups(lineups) {
    for (const side of ['home', 'away']) {
      const lineup = lineups?.[side];
      if (lineup?.length === 11 && lineup[0].role === 'GK' && lineup.every(slot=>Number.isFinite(slot.x)&&Number.isFinite(slot.y))) {
        for (const [index, slot] of lineup.entries()) {
          const player = this.players[side][index];
          const x = side === 'home' ? slot.x : 100 - slot.x;
          const y = side === 'home' ? slot.y : 100 - slot.y;
          Object.assign(player, { cardId: slot.id, role: slot.role, baseX: x, baseY: y, x, y, tx: x, ty: y });
        }
        continue;
      }
      const available = [...this.players[side]];
      for (const slot of lineup ?? []) {
        const position = player => {
          const x = side === 'home' ? player.baseX : 100 - player.baseX;
          const y = side === 'home' ? player.baseY : 100 - player.baseY;
          const role = player.role === slot.role || player.role.slice(1) === slot.role;
          return Math.hypot(x - slot.x, y - slot.y) - (role ? 40 : 0);
        };
        available.sort((a, b) => position(a) - position(b));
        const player = available.shift();
        if (player) player.cardId = slot.id;
      }
    }
    if (this.ball.carrier) {
      this.ball.x = this.ball.carrier.x;
      this.ball.y = this.ball.carrier.y;
    }
  }

  _actor(side, id) {
    return id && this.players[side].find(player => player.cardId === id && !player.sentOff);
  }

  _offender(event) {
    const candidates = this.players[event.team].filter(p => !p.sentOff && p.line !== 'GK');
    return this._actor(event.team, event.actorId)
      || candidates.find(p => event.secondYellow && p.yellowCards > 0)
      || candidates[event.seed % candidates.length];
  }

  restoreDiscipline(events) {
    for (const event of events) {
      if (event.type !== 'yellow' && event.type !== 'red') continue;
      if (this.appliedCards.has(event.id)) continue;
      const player = this._offender(event);
      if (!player) continue;
      this.appliedCards.add(event.id);
      if (event.type === 'yellow') player.yellowCards++;
      else Object.assign(player, { sentOff: true, x: -6, y: 50, walkOffAlpha: 0 });
    }
    if (this.ball.carrier?.sentOff) this.ball.carrier = this.players.home.find(player => !player.sentOff);
  }

  showEvent(event) {
    this.ball.flight = null;
    this.ball.inFlight = false;
    this.ballTrail = [];
    this._beginEvent(event);
  }

  endScene() {
    this.activeEvent = null;
    this.floatingCards = [];
    this.fxRings = [];
    this.redVignette = 0;
    this.ball.flight = null;
    this.ball.inFlight = false;
    this.ball.z = 0;
    this.ballTrail = [];
    this.ball.carrier = this.players[this.possession].find(player => !player.sentOff && player.line === 'MID')
      || this.players[this.possession].find(player => !player.sentOff);
    this.possessionTime = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.W = Math.max(1, rect.width);
    this.H = Math.max(1, rect.height);
    const width = Math.round(this.W * dpr), height = Math.round(this.H * dpr);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.padX = this.W * 0.052;
    this.padY = this.H * 0.056;
    this.fieldW = this.W - this.padX * 2;
    this.fieldH = this.H - this.padY * 2;
    this.scaleX = this.fieldW / 100;
    this.scaleY = this.fieldH / 100;
    this.playerRadius = clamp(Math.min(this.fieldW, this.fieldH) * .025, 7.75, 11.25);
    this.playerSpacing = this.playerRadius * 2 + 2.2;
    this._separatePlayers();
    if (this.pitchContext) {
      this.pitchLayer.width = width;
      this.pitchLayer.height = height;
      this.pitchContext.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawPitch(this.pitchContext);
    }
  }

  nx(x) { return this.padX + (x / 100) * this.fieldW; }
  ny(y) { return this.padY + (y / 100) * this.fieldH; }

  _initTeams() {
    this.players.home = this._buildTeam("home", this.config.homeFormation);
    this.players.away = this._buildTeam("away", this.config.awayFormation);
    this.allPlayers = [...this.players.home, ...this.players.away];
    // Give initial ball to home midfielder
    const starter = this.players.home.find(p => p.line === "MID") || this.players.home[5];
    this.possession = "home";
    this.ball.carrier = starter;
    this.ball.inFlight = false;
    this.ball.x = starter.x;
    this.ball.y = starter.y - 2;
    this.ball.z = 0;
  }

  _buildTeam(team, formKey) {
    const form = TACTICAL_DATA.formations[formKey] || TACTICAL_DATA.formations["4-3-3"];
    return form.players.map((bp, idx) => {
      const bx = team === "home" ? bp.x : 100 - bp.x;
      const by = team === "home" ? bp.y : 100 - bp.y;
      return {
        id: team + "_" + idx,
        idx,
        team,
        role: bp.role,
        line: bp.line,
        side: bp.side,
        baseX: bx,
        baseY: by,
        x: bx,
        y: by,
        vx: 0,
        vy: 0,
        tx: bx,
        ty: by,
        yellowCards: 0,
        sentOff: false,
        walkOffAlpha: 1,
        weight: 1,
        diveTimer: 0,
        diveDir: 0
      };
    });
  }

  // ===========================================================================
  // EVENT STATE MACHINE (GOAL, SAVE, YELLOW CARD, RED CARD)
  // ===========================================================================
  _beginEvent(event) {
    const team = event.team;
    const opponent = team === 'home' ? 'away' : 'home';
    const ownGoal = event.type === 'own_goal';
    const attack = this.players[team].filter(player => !player.sentOff && player.line !== 'GK');
    const defence = this.players[opponent].filter(player => !player.sentOff && player.line !== 'GK');
    const keeper = this.players[opponent][0];
    const ps = TACTICAL_DATA.playstyles[this.config[team + 'Playstyle']];
    const end = team === 'home' ? 0 : 100;
    const direction = team === 'home' ? 1 : -1;
    const striker = this._actor(ownGoal ? opponent : team, event.actorId)
      || attack.find(player => player.line === 'ATT') || attack[0];
    const passer = this._actor(team, event.assistId) || attack.find(player => player !== striker && player.line === 'MID');
    const offender = this._offender(event);
    const victim = defence.find(player => player.line === 'MID') || defence[0];
    const foul = ['foul', 'yellow', 'red'].includes(event.type);
    const penalty = event.type.startsWith('penalty') || event.type.startsWith('shootout');
    const attempt = event.type !== 'save' && !event.type.endsWith('missed');
    const data = { attacker: striker, assister: passer, oppGK: foul ? null : keeper, fouler: foul ? offender : null,
      victim: foul ? victim : null, end, direction, ps, attempt, penalty, foul, event };
    this.activeEvent = { team, opp: opponent, data, t: 0, stage: 0 };
    this.possession = foul ? opponent : team;
    const carrier = foul ? victim : penalty || ownGoal ? striker : passer || striker;
    this.ball.carrier = carrier;
    Object.assign(this.ball, { x: carrier.x, y: carrier.y, z: 0 });

    if (penalty) {
      Object.assign(striker, { x: 50, y: end + 14 * direction, tx: 50, ty: end + 13 * direction, vx: 0, vy: 0 });
      Object.assign(keeper, { x: 50, y: end + 2 * direction, tx: 50, ty: end + 2 * direction, vx: 0, vy: 0 });
      this.ball.carrier = null;
      Object.assign(this.ball, { x: 50, y: end + 11.5 * direction });
    }
  }

  _updateActiveEvent(dt) {
    const scene = this.activeEvent;
    const { attacker, assister, oppGK, fouler, victim, end, direction, ps, attempt, penalty, foul, event } = scene.data;
    scene.t += dt;

    if (foul) {
      if (scene.stage === 0) {
        fouler.tx = victim.x + (fouler.x > victim.x ? 2 : -2);
        fouler.ty = victim.y + (fouler.y > victim.y ? 2 : -2);
        if (scene.t < .85) return;
        scene.stage = 1;
        const red = event.type === 'red';
        const yellow = event.type === 'yellow';
        const color = red ? '#fb4b69' : yellow ? '#facc15' : '#e7edf1';
        this.fxRings.push({ x: fouler.x, y: fouler.y, r: 4, maxR: 38, color, alpha: 1 });
        if (yellow || red) {
          if (event.secondYellow) this.floatingCards.push({ player: fouler, type: 'yellow', age: 0, duration: .52 });
          this.floatingCards.push({ player: fouler, type: red ? 'red' : 'yellow',
            age: event.secondYellow ? -.52 : 0, duration: 1.8 });
          if (yellow) {
            fouler.yellowCards++;
            this.appliedCards.add(event.id);
          }
        }
        this.ball.carrier = null;
        this.ball.z = 0;
      }
      if (event.type === 'red' && scene.t >= (event.secondYellow ? 1.38 : .9) && !fouler.sentOff) {
        fouler.sentOff = true;
        this.appliedCards.add(event.id);
        this.redVignette = .85;
      }
      return;
    }

    const aim = 50 + (event.seed % 2 ? 1 : -1) * 5.4;
    const wide = ps.wingBias > .72;
    const aerial = ps.aerialChance > .58;
    const ownGoal = event.type === 'own_goal';
    if (scene.stage === 0 && !penalty && !ownGoal && assister) {
      assister.tx = wide ? (assister.x < 50 ? 10 : 90) : 50 + (assister.x < 50 ? -15 : 15);
      assister.ty = end + (aerial ? 59 : 32) * direction;
      attacker.tx = 50 + (attacker.x < 50 ? -7 : 7);
      attacker.ty = end + 17 * direction;
      if (scene.t >= .85) {
        scene.stage = 1;
        this._launchBall(assister, attacker, null, .68, aerial ? 19 : wide ? 12 : 1.5, wide ? 8 : 1);
      }
      return;
    }
    if (scene.stage < 2 && scene.t >= .72 && !this.ball.inFlight) {
      scene.stage = 2;
      attacker.tx = attacker.x;
      attacker.ty = attacker.y;
      const saved = event.type === 'save';
      const missed = !attempt && !saved;
      const spot = penalty ? null : attacker;
      this._launchBall(spot, null,
        { x: missed ? aim > 50 ? 68 : 32 : aim, y: end + (saved ? 5 * direction : -1.2 * direction) },
        .54, 2.2, penalty ? 0 : 2.4, true);
      oppGK.diveTimer = .95;
      oppGK.diveDir = aim > 50 ? 1 : -1;
      oppGK.tx = missed ? 50 : aim;
      oppGK.ty = end + 4 * direction;
      return;
    }
    if (scene.stage === 2 && !this.ball.inFlight) {
      scene.stage = 3;
      if (attempt) {
        const net = this.nets[scene.team === 'home' ? 'top' : 'bottom'];
        net.vel = 27;
        net.impactX = (this.ball.x - 42.5) / 15;
      } else if (event.type === 'save') {
        this._launchBall(null, null, { x: aim > 50 ? 82 : 18, y: end + 21 * direction }, .48, 5, 1);
      }
      this.fxRings.push({ x: this.ball.x, y: this.ball.y, r: 4, maxR: 30,
        color: attempt ? '#65d6ff' : event.type === 'save' ? '#61eab1' : '#eef3f4', alpha: .9 });
    }
    if (scene.stage === 3 && attempt && !penalty && !ownGoal && assister) {
      assister.tx = attacker.x + (assister.x < attacker.x ? -5 : 5);
      assister.ty = attacker.y + 5 * direction;
    }
  }

  // ===========================================================================
  // REAL-TIME TACTICAL AI & PHYSICS STEP
  // ===========================================================================
  _launchBall(fromPlayer, toPlayer, toPos, duration, maxZ = 0, curve = 0, isShot = false) {
    const sx = fromPlayer ? fromPlayer.x : this.ball.x;
    const sy = fromPlayer ? fromPlayer.y : this.ball.y;
    const ex = toPos ? toPos.x : toPlayer.x;
    const ey = toPos ? toPos.y : toPlayer.y;

    this.ball.carrier = null;
    this.ball.inFlight = true;
    this.ball.flight = {
      sx, sy, ex, ey,
      toPlayer,
      t: 0,
      duration: Math.max(0.22, duration),
      maxZ,
      curve,
      isShot
    };
  }

  _updateOpenPlay(dt) {
    const team = this.possession;
    const opp = team === "home" ? "away" : "home";
    const ps = TACTICAL_DATA.playstyles[team === "home" ? this.config.homePlaystyle : this.config.awayPlaystyle];
    const oppPs = TACTICAL_DATA.playstyles[opp === "home" ? this.config.homePlaystyle : this.config.awayPlaystyle];

    // Passing decision when a player holds the ball
    if (this.ball.carrier && !this.ball.inFlight) {
      const carrier = this.ball.carrier;
      this.possessionTime += dt;
      this.passCooldown -= dt * ps.passTempo;

      // Carrier dribbles slightly toward attacking goal or flank
      const dir = team === "home" ? -1 : 1;
      carrier.tx = clamp(carrier.x + (carrier.baseX - carrier.x) * .16, 8, 92);
      carrier.ty = Math.max(12, Math.min(88, carrier.y + dir * 5));

      // Check if an opponent presser intercepts/tackles!
      const nearestOpp = this._findNearestPlayer(opp, carrier.x, carrier.y, true);
      if (nearestOpp && Math.hypot((nearestOpp.x - carrier.x) * this.scaleX,
          (nearestOpp.y - carrier.y) * this.scaleY) < this.playerSpacing + 3) {
        if (this.random() < dt * (1.2 + oppPs.pressIntensity * 2.5)) {
          this.possession = opp;
          this.ball.carrier = nearestOpp;
          this.passCooldown = 0.45;
          this.possessionTime = 0;
          this.fxRings.push({ x: nearestOpp.x, y: nearestOpp.y, r: 4, maxR: 18, color: opp === "home" ? "#b8e1ff" : "#f9c46b", alpha: 0.7 });
          return;
        }
      }
      if (nearestOpp && this.possessionTime >= 5.5) {
        this._launchBall(carrier, nearestOpp, null, .6, 3);
        this.passCooldown = .48;
        this.possessionTime = 0;
        return;
      }

      if (this.passCooldown <= 0) {
        const mates = this.players[team].filter(p => !p.sentOff && p !== carrier);
        if (mates.length > 0) {
          // Score each teammate based on playstyle parameters
          let best = mates[0];
          let bestScore = -999;
          for (const m of mates) {
            const dist = Math.hypot(m.x - carrier.x, m.y - carrier.y);
            const forwardGain = (carrier.y - m.y) * (team === "home" ? 1 : -1);
            const isWide = Math.abs(m.x - 50) > 26 ? 1 : 0;

            let sc = this.random() * 14;
            sc += forwardGain * (0.4 + ps.directness * 1.1);
            sc += isWide * (ps.wingBias * 24 - 6);
            if (ps.directness < 0.4 && dist > 32) sc -= 22; // Tiki-Taka prefers short passes
            if (ps.directness > 0.75 && dist > 25) sc += 14; // Long-ball prefers long passes
            if (m.line === "GK" && forwardGain < 0) sc -= 12;

            if (sc > bestScore) {
              bestScore = sc;
              best = m;
            }
          }

          const dist = Math.hypot(best.x - carrier.x, best.y - carrier.y);
          const isAerial = dist > 26 && this.random() < ps.aerialChance;
          const dur = Math.max(0.32, Math.min(1.05, dist / (isAerial ? 42 : 54)));
          const maxZ = isAerial ? Math.min(18, dist * 0.35) : 0;
          const curve = isAerial ? (this.random() - 0.5) * 6 : 0;

          this._launchBall(carrier, best, null, dur, maxZ, curve, false);
          this.passCooldown = 0.55 + (1.1 - Math.min(1, ps.passTempo * 0.7));
        }
      }
    }
  }

  _computeTeamTargets(team) {
    const isHome = team === "home";
    const hasBall = this.possession === team;
    const ps = TACTICAL_DATA.playstyles[isHome ? this.config.homePlaystyle : this.config.awayPlaystyle];
    const dir = isHome ? -1 : 1; // attacking direction

    const ballX = this.ball.x;
    const ballY = this.ball.y;
    const activePlayers = this.players[team].filter(p => !p.sentOff);
    const activeCount = activePlayers.length;

    // Identify pressers when out of possession
    let pressers = [];
    if (!hasBall && !this.activeEvent) {
      const triggerHit = ps.pressIntensity >= .7 || (isHome ? ballY > 100 - ps.pressTriggerY : ballY < ps.pressTriggerY);
      if (triggerHit) {
        const sorted = activePlayers
          .filter(p => p.line !== "GK")
          .sort((a, b) => Math.hypot(a.x - ballX, a.y - ballY) - Math.hypot(b.x - ballX, b.y - ballY));
        const pressCount = ps.pressIntensity > .93 ? 3 : ps.pressIntensity > .8 ? 2 : 1;
        pressers = sorted.slice(0, pressCount);
      }
    }

    for (const p of this.players[team]) {
      if (p.sentOff) {
        // Walk off toward left sideline tunnel
        p.tx = -6;
        p.ty = 50;
        continue;
      }

      if (this.activeEvent && p === this.activeEvent.data.oppGK) continue;

      if (p.line === "GK") {
        // Sweeper-keeper steps out for High Line / Gegenpress / Tiki-Taka
        const gkBaseY = isHome ? (ps.highKeeper && hasBall ? 80 : 92) : (ps.highKeeper && hasBall ? 20 : 8);
        p.tx = 50 + (ballX - 50) * 0.16;
        p.ty = gkBaseY;
        continue;
      }

      // Skip overriding scripted event actors
      if (this.activeEvent) {
        const d = this.activeEvent.data;
        if (p === d.attacker || p === d.assister || p === d.fouler || p === d.victim || p === d.oppGK) {
          continue;
        }
      }
      if (!this.activeEvent && p === this.ball.carrier) continue;

      // 1. Base coordinates
      let tx = p.baseX;
      let ty = p.baseY;

      // 2. Dynamic 10-man / 9-man adaptation: slightly widen remaining players to cover gaps
      if (activeCount < 11) {
        tx = 50 + (tx - 50) * 1.08;
      }

      // 3. Apply playstyle horizontal compactness / width stretch
      const hFactor = hasBall ? ps.widthStretch : ps.hCompact;
      tx = 50 + (tx - 50) * hFactor;

      // 4. Ball-side pendulum shift (Adaptive Mid Block, Low Block, etc.)
      const shiftStrength = hasBall ? 0.24 : 0.42;
      tx += (ballX - 50) * shiftStrength;

      // 5. Vertical line shift based on possession & playstyle
      const lineShift = hasBall ? ps.attLineShift : ps.defLineShift;
      const teamCenter = isHome ? 58 : 42;
      ty = teamCenter + (ty - teamCenter) * (hasBall ? 1 : ps.vCompact);
      ty += isHome ? lineShift : -lineShift;

      // Follow ball vertically
      const ballFollow = hasBall ? 0.36 : 0.28;
      ty += (ballY - 50) * ballFollow;

      // 6. Catenaccio Sweeper/Libero drop
      if (ps.sweeperDrop && p.line === "DEF" && p.side === "C") {
        ty += isHome ? 6 : -6;
      }

      // 7. Wing Play / Wide Build-Up fullback overlaps in possession
      const fullBack = ['LB', 'RB', 'LWB', 'RWB'].includes(p.role);
      if (hasBall && fullBack) {
        if (ps.invert > .45) {
          tx += (50 - tx) * ps.invert * .67;
          ty += dir * 13 * ps.invert;
        } else if (ps.wingBias > .72 || ps.overlap > .6) {
          ty += dir * 13;
          tx = p.baseX < 50 ? Math.min(tx, 10) : Math.max(tx, 90);
        }
      }
      if (hasBall && ps.falseNine && ['CF','ST'].includes(p.role) && p.side === 'C') {
        ty -= dir * 13 * ps.falseNine;
      }
      if (hasBall && ps.rotation && p.line !== 'DEF') {
        tx += (ballX - p.baseX) * .13 * ps.rotation;
      }
      if (!hasBall && ps.marking && p.line !== 'ATT' && !this.activeEvent) {
        const rival = this._findNearestPlayer(isHome ? 'away' : 'home', p.baseX, p.baseY, true);
        if (rival) {
          tx += (rival.x - tx) * .28 * ps.marking;
          ty += (rival.y - ty) * .23 * ps.marking;
        }
      }

      // 8. Pressing behavior
      const pressIndex = pressers.indexOf(p);
      if (pressIndex >= 0) {
        const laneSide = p.x === ballX ? (p.idx % 2 === 0 ? 1 : -1) : Math.sign(p.x - ballX);
        const gap = this.playerSpacing;
        const flank = pressIndex === 0 ? laneSide * .5 : pressIndex === 1 ? -1.2 : 1.2;
        tx = ballX + flank * gap / this.scaleX;
        ty = ballY - dir * (pressIndex === 0 ? .85 : 1.5) * gap / this.scaleY;
      }

      // Clamp inside pitch
      p.tx = Math.max(5, Math.min(95, tx));
      p.ty = Math.max(7, Math.min(93, ty));
    }
  }

  _stepPhysics(dt) {
    const allPlayers = this.allPlayers;
    const { scaleX, scaleY, playerSpacing } = this;
    const lookAhead = .16;
    const avoidance = playerSpacing * 1.4;

    // Steer around projected neighbours in screen space before their markers touch.
    for (const p of allPlayers) {
      p.avoidX = 0;
      p.avoidY = 0;
      p.aheadX = (p.x + p.vx * lookAhead) * scaleX;
      p.aheadY = (p.y + p.vy * lookAhead) * scaleY;
      p.weight = p === this.ball.carrier || p.diveTimer > 0 ? .45 : 1;
    }
    for (let i = 0; i < allPlayers.length; i++) {
      const a = allPlayers[i];
      if (a.sentOff) continue;
      for (let j = i + 1; j < allPlayers.length; j++) {
        const b = allPlayers[j];
        if (b.sentOff) continue;
        const dx = b.aheadX - a.aheadX;
        const dy = b.aheadY - a.aheadY;
        const squared = dx * dx + dy * dy;
        if (squared < .01 || squared >= avoidance * avoidance) continue;
        const distance = Math.sqrt(squared);
        const push = (avoidance - distance) * 2 / distance;
        a.avoidX -= dx * push * a.weight;
        b.avoidX += dx * push * b.weight;
        a.avoidY -= dy * push * a.weight;
        b.avoidY += dy * push * b.weight;
      }
    }

    // Steering & inertia for every player
    for (const p of allPlayers) {
      if (p.diveTimer > 0) p.diveTimer = Math.max(0, p.diveTimer - dt);

      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const dist = Math.hypot(dx, dy);

      const ps = TACTICAL_DATA.playstyles[p.team === "home" ? this.config.homePlaystyle : this.config.awayPlaystyle];
      const maxSpeed = p.sentOff ? 12 : (p.diveTimer > 0 ? 34 : 18 * ps.counterSpeed);

      const direction = dist > .01 ? Math.min(maxSpeed / dist, 4.2) : 0;
      const dvx = dx * direction + clamp(p.avoidX / scaleX, -maxSpeed * .5, maxSpeed * .5);
      const dvy = dy * direction + clamp(p.avoidY / scaleY, -maxSpeed * .5, maxSpeed * .5);
      const accel = Math.min(1, dt * 6.5);
      p.vx += (dvx - p.vx) * accel;
      p.vy += (dvy - p.vy) * accel;

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (p.sentOff && p.x < 2) {
        p.walkOffAlpha = Math.max(0, p.walkOffAlpha - dt * 1.4);
      }
    }

    this._separatePlayers();

    // Ball physics
    if (this.ball.inFlight && this.ball.flight) {
      const f = this.ball.flight;
      f.t += dt;
      const u = Math.min(1, f.t / f.duration);
      const ex = f.toPlayer ? f.toPlayer.x : f.ex;
      const ey = f.toPlayer ? f.toPlayer.y : f.ey;

      const eased = f.isShot ? Math.pow(u, 0.85) : 1 - Math.pow(1 - u, 1.65);
      const bx = f.sx + (ex - f.sx) * eased + Math.sin(u * Math.PI) * f.curve;
      const by = f.sy + (ey - f.sy) * eased;
      const bz = Math.sin(u * Math.PI) * f.maxZ;

      this.ball.x = bx;
      this.ball.y = by;
      this.ball.z = bz;

      this.ballTrail.push({ x: this.nx(bx), y: this.ny(by), isShot: f.isShot });
      if (this.ballTrail.length > (f.isShot ? 14 : 9)) this.ballTrail.shift();

      if (u >= 1) {
        this.ball.inFlight = false;
        this.ball.z = 0;
        if (f.toPlayer && !f.toPlayer.sentOff) {
          this.ball.carrier = f.toPlayer;
          this.possession = f.toPlayer.team;
        }
        this.ball.flight = null;
      }
    } else if (this.ball.carrier) {
      const c = this.ball.carrier;
      const dir = c.team === "home" ? -1 : 1;
      this.ball.x = c.x + (c.vx * 0.05);
      this.ball.y = c.y + dir * 2.1 + (c.vy * 0.05);
      this.ball.z = 0;
      if (this.ballTrail.length > 0) this.ballTrail.shift();
    }

    // Spring-mesh goal net physics
    for (const key of ["top", "bottom"]) {
      const net = this.nets[key];
      const springK = 140;
      const damping = 7.5;
      const acc = -springK * net.bulge - damping * net.vel;
      net.vel += acc * dt;
      net.bulge += net.vel * dt;
      if (Math.abs(net.bulge) < 0.01 && Math.abs(net.vel) < 0.01) {
        net.bulge = 0;
        net.vel = 0;
      }
    }

    // Visual FX updates
    for (let i = this.fxRings.length - 1; i >= 0; i--) {
      const r = this.fxRings[i];
      r.r += dt * 42;
      r.alpha -= dt * 1.15;
      if (r.alpha <= 0) this.fxRings.splice(i, 1);
    }
    for (let i = this.floatingCards.length - 1; i >= 0; i--) {
      const fc = this.floatingCards[i];
      fc.age += dt;
      if (fc.age >= fc.duration) this.floatingCards.splice(i, 1);
    }
    if (this.redVignette > 0) this.redVignette = Math.max(0, this.redVignette - dt * 0.9);
  }

  _separatePlayers() {
    const players = this.allPlayers;
    const { scaleX, scaleY, playerSpacing } = this;
    const minSquared = playerSpacing * playerSpacing;
    // A few bounded passes resolve overlaps that remain after steering, including identical positions.
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (let i = 0; i < players.length; i++) {
        const a = players[i];
        if (a.sentOff) continue;
        for (let j = i + 1; j < players.length; j++) {
          const b = players[j];
          if (b.sentOff) continue;
          let dx = (b.x - a.x) * scaleX;
          let dy = (b.y - a.y) * scaleY;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared >= minSquared - .1) continue;
          let distance = Math.sqrt(distanceSquared);
          if (distance < .01) {
            const angle = (i * 5 + j * 13) * 2.4;
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            distance = 1;
          }
          const correction = (playerSpacing - distance) / (distance * (a.weight + b.weight));
          const x = dx * correction / scaleX, y = dy * correction / scaleY;
          a.x = clamp(a.x - x * a.weight, 2, 98);
          a.y = clamp(a.y - y * a.weight, 2, 98);
          b.x = clamp(b.x + x * b.weight, 2, 98);
          b.y = clamp(b.y + y * b.weight, 2, 98);
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  _findNearestPlayer(team, x, y, excludeGK = false) {
    let best = null;
    let minD = 999;
    for (const p of this.players[team]) {
      if (p.sentOff) continue;
      if (excludeGK && p.line === "GK") continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < minD) { minD = d; best = p; }
    }
    return best;
  }

  // ===========================================================================
  // RENDERING (HIGH-DPI BROADCAST PITCH, SPRING NETS, OVERLAYS, TOKENS, BALL)
  // ===========================================================================
  render() {
    const ctx = this.ctx;
    if (this.pitchContext) ctx.drawImage(this.pitchLayer, 0, 0, this.W, this.H);
    else this._drawPitch(ctx);
    this._drawGoalNet("top", true);
    this._drawGoalNet("bottom", false);
    if (this.config.showOverlays) this._drawOverlays();
    this._drawFxRings();
    this._drawPlayers();
    this._drawBall();
    this._drawFloatingCards();

    // Subtle red vignette on Red Card
    if (this.redVignette > 0.01) {
      const grad = ctx.createRadialGradient(this.W / 2, this.H / 2, this.W * 0.28, this.W / 2, this.H / 2, this.W * 0.75);
      grad.addColorStop(0, "rgba(244, 63, 94, 0)");
      grad.addColorStop(1, `rgba(244, 63, 94, ${this.redVignette * 0.32})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.W, this.H);
    }
  }

  _drawPitch(ctx) {
    ctx.fillStyle = "#1b4d30";
    ctx.fillRect(0, 0, this.W, this.H);

    // Mowed horizontal grass stripes
    const stripes = 12;
    const sh = this.H / stripes;
    ctx.fillStyle = "#205737";
    for (let i = 1; i < stripes; i += 2) {
      ctx.fillRect(0, i * sh, this.W, sh);
    }

    // Crisp pitch markings
    ctx.strokeStyle = "rgba(232, 246, 238, 0.45)";
    ctx.lineWidth = 1.4;

    // Outer boundary
    ctx.strokeRect(this.nx(0), this.ny(0), this.fieldW, this.fieldH);

    // Halfway line & center circle
    ctx.beginPath();
    ctx.moveTo(this.nx(0), this.ny(50));
    ctx.lineTo(this.nx(100), this.ny(50));
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(this.nx(50), this.ny(50), this.fieldW * 0.135, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(232, 246, 238, 0.55)";
    ctx.beginPath();
    ctx.arc(this.nx(50), this.ny(50), 2.3, 0, Math.PI * 2);
    ctx.fill();

    // Penalty & 6-yard boxes
    ctx.strokeRect(this.nx(21), this.ny(0), this.fieldW * 0.58, this.fieldH * 0.165);
    ctx.strokeRect(this.nx(36.5), this.ny(0), this.fieldW * 0.27, this.fieldH * 0.06);
    ctx.strokeRect(this.nx(21), this.ny(83.5), this.fieldW * 0.58, this.fieldH * 0.165);
    ctx.strokeRect(this.nx(36.5), this.ny(94), this.fieldW * 0.27, this.fieldH * 0.06);

    // Penalty spots
    ctx.beginPath();
    ctx.arc(this.nx(50), this.ny(11.5), 2, 0, Math.PI * 2);
    ctx.arc(this.nx(50), this.ny(88.5), 2, 0, Math.PI * 2);
    ctx.fill();

  }

  _drawGoalNet(key, isTop) {
    const ctx = this.ctx;
    const net = this.nets[key];
    const gx1 = this.nx(42.5);
    const gx2 = this.nx(57.5);
    const gw = gx2 - gx1;
    const depth = this.padY * 0.64;
    const yLine = isTop ? this.ny(0) : this.ny(100);
    const yBack = isTop ? yLine - depth : yLine + depth;
    const bulgePx = net.bulge * (isTop ? -9.5 : 9.5);
    const impX = gx1 + gw * Math.max(0.15, Math.min(0.85, net.impactX));

    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.moveTo(gx1, yLine);
    ctx.lineTo(gx1, yBack);
    ctx.quadraticCurveTo(impX, yBack + bulgePx, gx2, yBack);
    ctx.lineTo(gx2, yLine);
    ctx.closePath();
    ctx.fill();

    // Mesh lines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = 0.8;
    for (let i = 1; i < 8; i++) {
      const u = i / 8;
      const x = gx1 + gw * u;
      const localB = bulgePx * Math.sin(u * Math.PI);
      ctx.beginPath();
      ctx.moveTo(x, yLine);
      ctx.lineTo(x, yBack + localB);
      ctx.stroke();
    }

    // Goal frame
    ctx.strokeStyle = "rgba(241, 245, 249, 0.85)";
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(gx1, yLine);
    ctx.lineTo(gx1, yBack);
    ctx.quadraticCurveTo(impX, yBack + bulgePx, gx2, yBack);
    ctx.lineTo(gx2, yLine);
    ctx.stroke();
    ctx.restore();
  }

  _drawOverlays() {
    const ctx = this.ctx;
    ctx.save();
    if (!this.activeEvent) {
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1;
      for (const side of ["home", "away"]) {
        const backs = this.players[side].filter(player => !player.sentOff && player.line === "DEF");
        if (backs.length < 2) continue;
        const left = Math.min(...backs.map(player => player.x));
        const right = Math.max(...backs.map(player => player.x));
        const depth = backs.reduce((sum, player) => sum + player.y, 0) / backs.length;
        ctx.strokeStyle = side === "home" ? "rgba(184, 225, 255, .25)" : "rgba(249, 196, 107, .25)";
        ctx.beginPath();
        ctx.moveTo(this.nx(left), this.ny(depth));
        ctx.lineTo(this.nx(right), this.ny(depth));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 3. Active passing lane arrow if ball is in flight
    if (this.ball.inFlight && this.ball.flight) {
      const f = this.ball.flight;
      const ex = f.toPlayer ? f.toPlayer.x : f.ex;
      const ey = f.toPlayer ? f.toPlayer.y : f.ey;
      ctx.strokeStyle = f.isShot ? "rgba(56, 189, 248, 0.65)" : "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = f.isShot ? 2 : 1.3;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(this.nx(this.ball.x), this.ny(this.ball.y));
      ctx.lineTo(this.nx(ex), this.ny(ey));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  _drawFxRings() {
    const ctx = this.ctx;
    for (const r of this.fxRings) {
      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, r.alpha);
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(this.nx(r.x), this.ny(r.y), r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawPlayers() {
    const ctx = this.ctx;
    const rHome = this.playerRadius;
    const rAway = this.playerRadius;
    const fontSize = clamp(this.playerRadius * .88, 7.5, 10);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;

    const tokenShape = (player, x, y, radius) => {
      ctx.beginPath();
      if (player.diveTimer > 0) ctx.ellipse(x, y, radius * 1.5, radius * .63, -.32 * player.diveDir, 0, Math.PI * 2);
      else ctx.arc(x, y, radius, 0, Math.PI * 2);
    };

    // Opponent tokens
    for (const p of this.players.away) {
      if (p.walkOffAlpha <= 0.02) continue;
      const cx = this.nx(p.x);
      const cy = this.ny(p.y);
      ctx.save();
      ctx.globalAlpha = p.walkOffAlpha;

      // Active carrier ring
      if (this.ball.carrier === p) {
        ctx.strokeStyle = "rgba(249, 196, 107, 0.7)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, rAway + 4, 0, Math.PI * 2);
        ctx.stroke();
      }

      // GK dive glove highlight
      if (p.diveTimer > 0) {
        ctx.strokeStyle = "rgba(52, 211, 153, 0.85)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, rAway + 6, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.arc(cx, cy + 2, rAway, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#f9c46b";
      ctx.strokeStyle = "#0d131b";
      ctx.lineWidth = 1.9;
      tokenShape(p, cx, cy, rAway);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#0d131b";
      ctx.fillText(p.role, cx, cy + .5);

      // Persistent Yellow Card badge on token
      if (p.yellowCards > 0 && !p.sentOff) {
        ctx.fillStyle = "#facc15";
        ctx.strokeStyle = "#0d131b";
        ctx.lineWidth = 1;
        ctx.fillRect(cx + rAway * 0.45, cy - rAway - 2, 5.5, 7.5);
        ctx.strokeRect(cx + rAway * 0.45, cy - rAway - 2, 5.5, 7.5);
      }
      ctx.restore();
    }

    // Your XI tokens with crisp role labels
    for (const p of this.players.home) {
      if (p.walkOffAlpha <= 0.02) continue;
      const cx = this.nx(p.x);
      const cy = this.ny(p.y);
      ctx.save();
      ctx.globalAlpha = p.walkOffAlpha;

      if (this.ball.carrier === p) {
        ctx.strokeStyle = "rgba(184, 225, 255, 0.8)";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(cx, cy, rHome + 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (p.diveTimer > 0) {
        ctx.strokeStyle = "rgba(52, 211, 153, 0.85)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, rHome + 6, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = "rgba(0,0,0,0.32)";
      ctx.beginPath();
      ctx.arc(cx, cy + 2.2, rHome, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#b8e1ff";
      ctx.strokeStyle = "#0d131b";
      ctx.lineWidth = 2;
      tokenShape(p, cx, cy, rHome);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#0d131b";
      ctx.fillText(p.role, cx, cy + 0.5);

      if (p.yellowCards > 0 && !p.sentOff) {
        ctx.fillStyle = "#facc15";
        ctx.strokeStyle = "#0d131b";
        ctx.lineWidth = 1;
        ctx.fillRect(cx + rHome * 0.52, cy - rHome - 1, 6, 8);
        ctx.strokeRect(cx + rHome * 0.52, cy - rHome - 1, 6, 8);
      }
      ctx.restore();
    }
  }

  _drawBall() {
    const ctx = this.ctx;
    const bx = this.nx(this.ball.x);
    const by = this.ny(this.ball.y);
    const z = this.ball.z || 0;
    const baseR = Math.max(4.6, Math.min(5.8, this.W * 0.011));
    const visualR = baseR * (1 + z * 0.038);

    // Motion trail
    for (let i = 0; i < this.ballTrail.length; i++) {
      const pt = this.ballTrail[i];
      const ratio = (i + 1) / this.ballTrail.length;
      ctx.fillStyle = pt.isShot
        ? `rgba(56, 189, 248, ${ratio * 0.52})`
        : `rgba(255, 255, 255, ${ratio * 0.3})`;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, baseR * (0.4 + ratio * 0.55), 0, Math.PI * 2);
      ctx.fill();
    }

    // 3D Ground shadow (separates from ball when z > 0)
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.max(0.16, 0.42 - z * 0.012)})`;
    ctx.beginPath();
    ctx.arc(bx + 2 + z * 0.55, by + 2.5 + z * 0.75, baseR * Math.max(0.65, 1 - z * 0.015), 0, Math.PI * 2);
    ctx.fill();

    // Ball body (lifted slightly in Y when in air)
    const drawY = by - z * 0.65;
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#0d131b";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(bx, drawY, visualR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  _drawFloatingCards() {
    const ctx = this.ctx;
    for (const fc of this.floatingCards) {
      if (fc.age < 0) continue;
      const p = fc.player;
      const cx = this.nx(p.x) + 18;
      const cy = this.ny(p.y) - 18 - Math.min(14, fc.age * 24);
      const scale = Math.min(1, fc.age * 6);
      const alpha = fc.age > fc.duration - 0.4 ? Math.max(0, (fc.duration - fc.age) / 0.4) : 1;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.18 + Math.sin(fc.age * 8) * 0.06);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;

      ctx.fillStyle = fc.type === "red" ? "#f43f5e" : "#facc15";
      ctx.strokeStyle = "#0d131b";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-8, -11, 16, 22, 3);
      else ctx.rect(-8, -11, 16, 22);
      ctx.fill();
      ctx.stroke();

      // Glossy highlight
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.fillRect(-5, -8, 3, 16);
      ctx.restore();
    }
  }

}
