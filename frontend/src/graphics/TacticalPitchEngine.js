import { spacePlayers, steerPlayers } from './pitchSpacing.js';
import { tacticalData as TACTICAL_DATA } from './tacticalData.ts';

const clamp = (value, lower, upper) => Math.max(lower, Math.min(upper, value));
const smoothStep = t => t * t * (3 - 2 * t);
const BALL_TRAIL_SECONDS = .48;
const BALL_TRAIL_FADE_SECONDS = .14;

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

  step(dt, motionDt = dt) {
    if (this.activeEvent) this._updateActiveEvent(dt);
    else this._updateOpenPlay(dt);
    if (!this.activeEvent?.data.shootout) {
      this._computeTeamTargets('home');
      this._computeTeamTargets('away');
    }
    this._stepPhysics(dt, motionDt);
  }

  setLineups(lineups) {
    for (const side of ['home', 'away']) {
      const lineup = lineups?.[side];
      if (lineup?.length === 11 && lineup[0].role === 'GK' && lineup.every(slot=>Number.isFinite(slot.x)&&Number.isFinite(slot.y))) {
        for (const [index, slot] of lineup.entries()) {
          const player = this.players[side][index];
          const x = side === 'home' ? slot.x : 100 - slot.x;
          const y = side === 'home' ? slot.y : 100 - slot.y;
          Object.assign(player, { cardId: slot.id, shirtNumber: slot.shirtNumber, role: slot.role, baseX: x, baseY: y, x, y, tx: x, ty: y });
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
        if (player) Object.assign(player, { cardId: slot.id, shirtNumber: slot.shirtNumber });
      }
    }
    // setLineups replaces the preview slots with recorded ones. Resolve those
    // too, before the first paint (including reduced-motion and joined games).
    this._arrange();
  }

  _arrange() {
    spacePlayers(this);
    if (this.ball.carrier) this._placeBall();
  }

  _placeBall() {
    const c = this.ball.carrier;
    this.ball.x = c.x;
    this.ball.y = c.y + this._touchOffset(c);
    this.ball.z = 0;
  }

  _touchOffset(player) {
    return (player.team === 'home' ? -1 : 1) * (this.playerRadius + this.ballRadius + 2.5) / this.scaleY;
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
    if (this.ball.carrier?.sentOff) {
      this.ball.carrier = this._findNearestPlayer(this.possession, this.ball.x, this.ball.y, true);
    }
    this._arrange();
  }

  showEvent(event) {
    this.ball.flight = null;
    this.ball.inFlight = false;
    this.ballTrail = [];
    this._beginEvent(event);
    this._arrange();
  }

  endScene(resumePlay = true) {
    if (!this.activeEvent) return;
    const { data, opp } = this.activeEvent;
    if (data.oppGK) data.oppGK.diveTimer = 0;
    if (data.fouler?.sentOff) data.fouler.walkOffAlpha = 0;
    this.activeEvent = null;
    this.floatingCards = [];
    this.fxRings = [];
    this.redVignette = 0;
    this.ball.flight = null;
    this.ball.inFlight = false;
    this.ball.z = 0;
    this.ballTrail = [];
    this.ball.carrier = null;
    if (resumePlay) {
      if (!data.foul) this.possession = opp;
      const next = this._findNearestPlayer(this.possession, this.ball.x, this.ball.y, true);
      if (next) this._launchBall(null, next, null, .47, 2);
    }
    this.possessionTime = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (this.scaleX && (!rect.width || !rect.height)) return;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    const horizontal = this.config.horizontal;
    this.W = (horizontal ? rect.height : rect.width) || this.W;
    this.H = (horizontal ? rect.width : rect.height) || this.H;
    const width = Math.round((horizontal ? this.H : this.W) * dpr);
    const height = Math.round((horizontal ? this.W : this.H) * dpr);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.padX = this.W * 0.052;
    this.padY = this.H * 0.056;
    this.fieldW = this.W - this.padX * 2;
    this.fieldH = this.H - this.padY * 2;
    this.scaleX = this.fieldW / 100;
    this.scaleY = this.fieldH / 100;
    const short = Math.min(this.fieldW, this.fieldH);
    this.playerRadius = Math.min(short * .04, clamp(short * .029, 8, 12));
    this.playerSpacing = this.playerRadius * 2.88;
    this.ballRadius = this.playerRadius * .5;
    this._arrange();
    if (this.pitchContext) {
      this.pitchLayer.width = Math.round(this.W * dpr);
      this.pitchLayer.height = Math.round(this.H * dpr);
      this.pitchContext.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawPitch(this.pitchContext);
    }
  }

  setLightPitch(light) {
    if (Boolean(this.lightPitch) === light) return;
    this.lightPitch = light;
    if (this.pitchContext) this._drawPitch(this.pitchContext);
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
        profile: TACTICAL_DATA.playstyles[this.config[team + 'Playstyle']],
        pressing: false,
        cardId: undefined, pressDistance: 0,
        minY: 0, maxY: 100, clearance: 0,
        layoutX: bx, layoutY: by, goalX: bx, goalY: by,
        nextVX: 0, nextVY: 0, avoidX: 0, avoidY: 0,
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
    const victim = offender && this._findNearestPlayer(opponent, offender.x, offender.y, true) || defence[0];
    const foul = ['foul', 'yellow', 'red'].includes(event.type);
    const penalty = event.type.startsWith('penalty') || event.type.startsWith('shootout');
    const attempt = event.type !== 'save' && !event.type.endsWith('missed');
    const data = { attacker: striker, assister: passer, oppGK: foul ? null : keeper, fouler: foul ? offender : null,
      shootout: event.type.startsWith('shootout'),
      victim: foul ? victim : null, end, direction, ps, attempt, penalty, foul, event };
    this.activeEvent = { team, opp: opponent, data, t: 0, stage: 0 };
    this.possession = foul ? opponent : team;
    const carrier = foul ? victim : penalty || ownGoal ? striker : passer || striker;
    this.ball.carrier = null;
    this.ball.z = 0;
    if (penalty) {
      Object.assign(striker, { x: 50, y: end + 22 * direction, tx: 50, ty: end + 19 * direction, vx: 0, vy: 0 });
      Object.assign(keeper, { x: 50, y: end + 2 * direction, tx: 50, ty: end + 2 * direction, vx: 0, vy: 0 });
      this.ball.carrier = null;
      Object.assign(this.ball, { x: 50, y: end + 11.5 * direction });
    } else {
      // Use the opening beat to connect the previous touch to this play.
      // Never teleport the ball across the pitch on a change of possession.
      const distance = Math.hypot(this.ball.x - carrier.x, this.ball.y - carrier.y);
      if (distance > 6) this._launchBall(null, carrier, null, Math.min(.58, distance / 65), distance * .08);
      else this.ball.carrier = carrier;
      if (!foul) {
        keeper.tx = 50;
        keeper.ty = end + 5 * direction;
      }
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
          const spot = this._cardSpot(fouler);
          if (event.secondYellow) this.floatingCards.push({ ...spot, player: fouler, type: 'yellow', age: 0, duration: .52 });
          this.floatingCards.push({ ...spot, player: fouler, type: red ? 'red' : 'yellow',
            age: event.secondYellow ? -.52 : 0, duration: 1.8 });
          if (yellow) {
            fouler.yellowCards++;
            this.appliedCards.add(event.id);
          }
        }
        this.ball.carrier = null;
        this.ball.z = 0;
        fouler.tx = fouler.x;
        fouler.ty = fouler.y;
        victim.tx = victim.x;
        victim.ty = victim.y;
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
      // A recorded save meets the shot. For goals, leave daylight between
      // the ball and the diving keeper, especially in the shootout close-up.
      const shotSide = aim > 50 ? 1 : -1;
      oppGK.diveTimer = .95;
      oppGK.diveDir = attempt ? -shotSide : shotSide;
      oppGK.tx = 50 + oppGK.diveDir * (attempt && !penalty ? 2.6 : 5.4);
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
    // Start and finish at the touch point, never through the role label.
    const sx = fromPlayer ? fromPlayer.x : this.ball.x;
    const sy = fromPlayer ? fromPlayer.y + this._touchOffset(fromPlayer) : this.ball.y;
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
          (nearestOpp.y - carrier.y) * this.scaleY) < this.playerSpacing + this.ballRadius * 2 + 3) {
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

    // Keep pressure roles stable through close calls. Only the first player
    // closes the carrier. The two covering players screen different outlets.
    const pressers = [];
    const trigger = ps.pressIntensity >= .7 || (isHome ? ballY > 100 - ps.pressTriggerY : ballY < ps.pressTriggerY);
    if (!hasBall && !this.activeEvent && trigger) {
      const count = ps.pressIntensity > .93 ? 3 : ps.pressIntensity > .8 ? 2 : 1;
      for (const p of activePlayers) {
        if (p.line === 'GK') continue;
        p.pressDistance = Math.hypot((p.x - ballX) * this.scaleX, (p.y - ballY) * this.scaleY)
          - (p.pressing ? this.playerSpacing * .65 : 0);
      }
      const eligible = activePlayers.filter(p => p.line !== 'GK').sort((a, b) => a.pressDistance - b.pressDistance);
      pressers.push(...eligible.slice(0, count));
      if (pressers.length === 3 && pressers[1].x > pressers[2].x) {
        [pressers[1], pressers[2]] = [pressers[2], pressers[1]];
      }
    }

    for (const p of this.players[team]) {
      p.pressing = pressers.includes(p);
      if (p.sentOff) continue;

      if (this.activeEvent) {
        const d = this.activeEvent.data;
        if (p === d.oppGK || p === d.fouler || p === d.victim) continue;
        if (!d.foul && (p === d.attacker || (!d.penalty && p === d.assister))) continue;
      }

      if (p.line === "GK") {
        // Sweeper-keeper steps out for High Line / Gegenpress / Tiki-Taka
        const gkBaseY = isHome ? (ps.highKeeper && hasBall ? 80 : 92) : (ps.highKeeper && hasBall ? 20 : 8);
        p.tx = 50 + (ballX - 50) * 0.16;
        p.ty = gkBaseY;
        continue;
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

      // Shift the block as one unit. Reduce the shift near the touchline
      // rather than stacking adjacent channels on a hard boundary.
      const shiftStrength = hasBall ? .24 : .42;
      tx += (ballX - 50) * shiftStrength * (1 - .55 * Math.abs(tx - 50) / 50);

      // Translate a formation's centre, keeping depth between lines even
      // when the ball is on the goal line. Mirror the same motion for away.
      const lineShift = hasBall ? ps.attLineShift : ps.defLineShift;
      const depth = hasBall ? .85 : .84 * ps.vCompact;
      const centre = 50 - dir * (hasBall ? 0 : 9) - dir * lineShift * .6;
      const follow = (ballY - 50) * (hasBall ? .32 : .28);
      const span = depth * 35;
      ty = clamp(centre + follow, 9 + span, 91 - span) + (ty - (isHome ? 45 : 55)) * depth;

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
        const gap = this.playerSpacing;
        const side = (pressers.length === 2 && p.x > ballX) || pressIndex === 2 ? 1 : -1;
        tx = ballX + (pressIndex === 0 ? 0 : side * 1.65 * gap / this.scaleX);
        ty = ballY - dir * (pressIndex === 0 ? .6 : 1.45) * gap / this.scaleY;
      }

      // Clamp inside pitch
      p.tx = Math.max(5, Math.min(95, tx));
      p.ty = Math.max(7, Math.min(93, ty));
    }
  }

  _stepPhysics(dt, motionDt) {
    for (const p of this.allPlayers) {
      if (p.diveTimer > 0) p.diveTimer = Math.max(0, p.diveTimer - dt);
      // Fade at the dismissal spot, without passing through the other team.
      if (p.sentOff) p.walkOffAlpha = Math.max(0, p.walkOffAlpha - dt * 2.4);
    }
    if (this.activeEvent?.data.shootout) {
      // Only the two pinned players appear in the close-up. Sample their
      // run-up and dive directly, even if the viewer joined halfway through.
      const { data, t } = this.activeEvent;
      const { attacker, oppGK, end, direction } = data;
      const run = smoothStep(clamp(t / .72, 0, 1));
      const dive = smoothStep(clamp((t - .72) / .54, 0, 1));
      const touch = 11.5 + Math.abs(this._touchOffset(attacker));
      attacker.y = end + direction * (22 + run * (touch - 22));
      oppGK.x = 50 + (oppGK.tx - 50) * dive;
      oppGK.y = end + direction * (2 + 2 * dive);
    } else {
      steerPlayers(this, motionDt, dt);
    }

    // Ball physics
    if (this.ball.inFlight && this.ball.flight) {
      const f = this.ball.flight;
      f.t += dt;
      const u = Math.min(1, f.t / f.duration);
      const ex = f.toPlayer ? f.toPlayer.x : f.ex;
      const ey = f.toPlayer ? f.toPlayer.y + this._touchOffset(f.toPlayer) : f.ey;

      const eased = u * (1 + (f.isShot ? .13 : .36) * (1 - u));
      const bx = f.sx + (ex - f.sx) * eased + Math.sin(u * Math.PI) * f.curve;
      const by = f.sy + (ey - f.sy) * eased;
      const bz = Math.sin(u * Math.PI) * f.maxZ;

      this.ball.x = bx;
      this.ball.y = by;
      this.ball.z = bz;

      this.ballTrail.push({ x: bx, y: by, z: bz, isShot: f.isShot, age: 0 });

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
      this._placeBall();
    }
    for (const point of this.ballTrail) point.age += dt;
    if (!this.ball.inFlight && (this.ballTrail.at(-1)?.age ?? 0) > BALL_TRAIL_FADE_SECONDS) {
      this.ballTrail.length = 0;
    } else {
      while (this.ballTrail.length && this.ballTrail[0].age > BALL_TRAIL_SECONDS) this.ballTrail.shift();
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
    const horizontal = this.config.horizontal;
    if (horizontal) {
      ctx.save();
      ctx.translate(this.H, 0);
      ctx.rotate(Math.PI / 2);
    }
    // Keep the same goal in frame across alternating shootout kicks. The
    // recorded side, coordinates and result stay in match space.
    const shootout = this.activeEvent?.data.shootout;
    const flip = shootout && this.activeEvent.team === 'away';
    if (shootout) {
      ctx.save();
      ctx.translate(-this.W * .6, flip ? this.H * 2.2 : 0);
      ctx.scale(2.2, flip ? -2.2 : 2.2);
    }
    if (this.pitchContext && !shootout) ctx.drawImage(this.pitchLayer, 0, 0, this.W, this.H);
    else this._drawPitch(ctx);
    this._drawGoalNet("top", true);
    this._drawGoalNet("bottom", false);
    if (this.config.showOverlays) this._drawOverlays();
    this._drawFxRings();
    this._drawTrail();
    this._drawPlayers(flip);
    this._drawBall();
    this._drawFloatingCards();
    if (shootout) ctx.restore();

    // Subtle red vignette on Red Card
    if (this.redVignette > 0.01) {
      const grad = ctx.createRadialGradient(this.W / 2, this.H / 2, this.W * 0.28, this.W / 2, this.H / 2, this.W * 0.75);
      grad.addColorStop(0, "rgba(244, 63, 94, 0)");
      grad.addColorStop(1, `rgba(244, 63, 94, ${this.redVignette * 0.32})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    if (horizontal) ctx.restore();
    if (horizontal && !shootout) this._drawMatchLabels(ctx);
  }

  _drawMatchLabels(ctx) {
    const scene = this.activeEvent?.data;
    if (!scene) return;
    const { event, attacker, assister, fouler, oppGK } = scene;
    const actor = fouler ?? (event.type === "save" ? oppGK : attacker);
    const tags = [
      [actor, event.actorName, event.type === "save" ? event.keeperId : event.actorId],
      [assister, event.assistName, event.assistId],
    ];
    const radius = this._markerRadius();
    const placed = [];
    const height = Math.max(11, radius * 1.42);
    const screenX = player => this.H - this.ny(player.y);
    const screenY = player => this.nx(player.x);
    ctx.save();
    ctx.font = `800 ${height * .77}px "Figtree Variable", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [player, name, id] of tags) {
      if (!player || !name || !id || player.cardId !== id || player.walkOffAlpha < .6) continue;
      const width = Math.min(ctx.measureText(name).width + 10, this.H * .26);
      const x = clamp(screenX(player) - width / 2, 2, this.H - width - 2);
      const y = [screenY(player) + radius + 3, screenY(player) - radius - height - 3].find(top =>
        top >= 2 && top + height < this.W - 2 &&
        !this.allPlayers.some(other => other !== player && other.walkOffAlpha > .1 &&
          screenX(other) > x - radius && screenX(other) < x + width + radius &&
          screenY(other) > top - radius && screenY(other) < top + height + radius) &&
        !placed.some(tag => x < tag.x + tag.width && x + width > tag.x && top < tag.y + height && top + height > tag.y));
      if (y === undefined) continue;
      placed.push({ x, y, width });
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, height / 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.fillStyle = "#1c1145";
      ctx.fillText(name, x + width / 2, y + height * .53, width - 6);
    }
    ctx.restore();
  }

  _drawPitch(ctx) {
    ctx.fillStyle = this.lightPitch ? "#4b2fe3" : "#291669";
    ctx.fillRect(0, 0, this.W, this.H);
    const stripe = this.fieldH / 12;
    ctx.fillStyle = this.lightPitch ? "#583ced" : "#2e1974";
    for (let i = 0; i < 12; i += 2) ctx.fillRect(this.padX, this.padY + i * stripe, this.fieldW, stripe);

    ctx.strokeStyle = this.lightPitch ? "#cbbaff" : "#9179d9";
    ctx.lineWidth = 1.4;
    const circle = Math.min(this.fieldW * .135, this.fieldH * .11);
    // Outer boundary
    ctx.strokeRect(this.nx(0), this.ny(0), this.fieldW, this.fieldH);

    // Halfway line & center circle
    ctx.beginPath();
    ctx.moveTo(this.nx(0), this.ny(50));
    ctx.lineTo(this.nx(100), this.ny(50));
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(this.nx(50), this.ny(50), circle, 0, Math.PI * 2);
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

    for (const top of [true, false]) {
      const y = this.ny(top ? 11.5 : 88.5);
      ctx.beginPath();
      ctx.arc(this.nx(50), y, 1.85, 0, Math.PI * 2);
      ctx.fill();
      const edge = Math.asin(Math.min(1, .05 * this.fieldH / circle));
      ctx.beginPath();
      ctx.arc(this.nx(50), y, circle, top ? edge : Math.PI + edge, top ? Math.PI - edge : 2 * Math.PI - edge);
      ctx.stroke();
    }
    for (const [x, y, turn] of [[0, 0, 0], [100, 0, 1], [100, 100, 2], [0, 100, 3]]) {
      ctx.beginPath();
      ctx.arc(this.nx(x), this.ny(y), circle * .17, turn * Math.PI / 2, (turn + 1) * Math.PI / 2);
      ctx.stroke();
    }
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
    const bulgePx = net.bulge * this.padY * (isTop ? -.2 : .2);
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
    ctx.beginPath();
    for (let i = 1; i < 10; i++) {
      const u = i / 10;
      const x = gx1 + gw * u;
      ctx.moveTo(x, yLine);
      ctx.lineTo(x, yBack + bulgePx * 2 * u * (1 - u));
    }
    for (let i = 1; i < 3; i++) {
      const y = yLine + (yBack - yLine) * i / 3;
      ctx.moveTo(gx1, y);
      ctx.quadraticCurveTo(impX, y + bulgePx * i / 3, gx2, y);
    }
    ctx.stroke();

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
      const ey = f.toPlayer ? f.toPlayer.y + this._touchOffset(f.toPlayer) : f.ey;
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

  _drawPlayers(flip) {
    const ctx = this.ctx;
    const r = this._markerRadius();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `850 ${Math.max(7.5, r * .93)}px "Unbounded Variable", system-ui, sans-serif`;
    const scene = this.activeEvent?.data;
    for (const p of this.allPlayers) {
      if (p.walkOffAlpha <= .02) continue;
      if (scene?.shootout && p !== scene.attacker && p !== scene.oppGK) continue;
      const x = this.nx(p.x), y = this.ny(p.y);
      const kit = p.team === "home"
        ? this.lightPitch ? "#ff6a1a" : "#ff7d33"
        : this.lightPitch ? "#13d6a0" : "#3df2bf";
      const focus = p === this.ball.carrier || (scene?.penalty && scene.attacker === p);
      const dive = p.diveTimer > 0 ? Math.sin(Math.PI * p.diveTimer / .95) : 0;
      ctx.globalAlpha = p.walkOffAlpha;
      if (focus || dive) {
        ctx.strokeStyle = dive ? "#3df2bf" : "#ffd84a";
        ctx.lineWidth = 1.55;
        ctx.beginPath();
        ctx.arc(x, y, r + 3.4 + dive * 2.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(18,10,45,.6)";
      ctx.beginPath();
      ctx.arc(x, y + 2, r + .4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = kit;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (dive) ctx.ellipse(x, y, r * (1 + dive * .5), r * (1 - dive * .29), -.32 * p.diveDir * dive, 0, Math.PI * 2);
      else ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // The maximum width matters for LWB/RWB on small screens and when
      // the system font differs from the one used in the rest of the UI.
      ctx.fillStyle = p.team === "home" ? "#1c1145" : "#063b2d";
      ctx.save();
      ctx.translate(x, y);
      if (flip) ctx.scale(1, -1);
      if (this.config.horizontal) ctx.rotate(-Math.PI / 2);
      ctx.fillText(p.shirtNumber ?? p.role, 0, .45, 1.68 * r);
      ctx.restore();

      if (p.yellowCards > 0 && !p.sentOff) {
        ctx.fillStyle = "#ffdb45";
        ctx.lineWidth = 1.1;
        ctx.fillRect(x + r * .5, y - r * 1.15, r * .54, r * .73);
        ctx.strokeRect(x + r * .5, y - r * 1.15, r * .54, r * .73);
      }
    }
    ctx.globalAlpha = 1;
  }

  _markerRadius() {
    // Use some of the existing marker clearance on wider broadcasts.
    return this.playerRadius + (this.config.horizontal && this.H >= 520 ? .9 : 0);
  }

  _drawTrail() {
    if (this.ballTrail.length < 2) return;
    const ctx = this.ctx;
    const last = this.ballTrail.at(-1);
    const opacity = Math.max(0, 1 - last.age / BALL_TRAIL_FADE_SECONDS);
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = "#fff";
    ctx.globalAlpha = opacity * (last.isShot ? .94 : .64);
    ctx.lineWidth = Math.max(1.8, this.ballRadius * (last.isShot ? .68 : .46));
    ctx.setLineDash([1, Math.max(3.5, this.ballRadius * 1.25)]);
    ctx.beginPath();
    this.ballTrail.forEach((point, index) => {
      const x = this.nx(point.x), y = this.ny(point.y) - point.z * .65;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  }

  _drawBall() {
    const ctx = this.ctx;
    const bx = this.nx(this.ball.x);
    const by = this.ny(this.ball.y);
    const z = this.ball.z || 0;
    const baseR = this.ballRadius;
    const visualR = baseR * (1 + z * .032);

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
    ctx.save();
    if (this.ball.flight?.isShot || this.ballTrail.at(-1)?.isShot) {
      ctx.shadowColor = "#ffd84a";
      ctx.shadowBlur = baseR * 2.1;
    }
    ctx.beginPath();
    ctx.arc(bx, drawY, visualR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "#142432";
    ctx.beginPath();
    ctx.arc(bx, drawY, visualR * .32, 0, Math.PI * 2);
    ctx.fill();
  }

  _cardSpot(player) {
    // Pick an unoccupied side once so the card cannot flicker between lanes.
    let best = -Infinity, spot;
    for (let i = 0; i < 12; i++) {
      const angle = -Math.PI / 2 + i * Math.PI / 6;
      const dx = 33 * Math.cos(angle), dy = 33 * Math.sin(angle);
      const x = this.nx(player.x) + dx * this.playerRadius / 12;
      const y = this.ny(player.y) + dy * this.playerRadius / 12 - 3;
      let free = Math.min(x, y, this.W - x, this.H - y, Math.hypot(this.nx(this.ball.x) - x, this.ny(this.ball.y) - y));
      for (const other of this.allPlayers) {
        if (!other.sentOff && other !== player) free = Math.min(free, Math.hypot(this.nx(other.x) - x, this.ny(other.y) - y));
      }
      if (free > best) {
        best = free;
        spot = { dx, dy };
      }
    }
    return spot;
  }

  _drawFloatingCards() {
    const ctx = this.ctx;
    for (const fc of this.floatingCards) {
      if (fc.age < 0) continue;
      const p = fc.player;
      const size = this.playerRadius / 12;
      const cx = clamp(this.nx(p.x) + fc.dx * size, 11, this.W - 11);
      const cy = clamp(this.ny(p.y) + fc.dy * size - Math.min(5, fc.age * 12), 14, this.H - 14);
      const scale = Math.min(1, fc.age * 6) * size;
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
