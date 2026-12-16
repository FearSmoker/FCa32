import assert from 'node:assert/strict';
import test from 'node:test';
import { TacticalPitchEngine } from '../../frontend/src/graphics/TacticalPitchEngine.js';
import { pitchTimeline } from '../../frontend/src/graphics/pitchTimeline.ts';
import { matchResult } from '../../frontend/src/config/matchResult.ts';
import { tacticalData as data } from '../../frontend/src/graphics/tacticalData.ts';

function createPitch(options = {}, width = 390, height = 350) {
  const gradient = { addColorStop() {} };
  const context = new Proxy({}, {
    get: (target, key) => target[key] ?? (() => gradient),
  });
  const canvas = { width: 0, height: 0, getContext: () => context, getBoundingClientRect: () => ({ width, height }) };
  return new TacticalPitchEngine(canvas, { random: () => .43, ...options });
}

function play(pitch, patch, seconds = 2.6) {
  pitch.showEvent({ id: 'incident', seed: 5, team: 'home', ...patch });
  for (let time = 0; time < seconds; time += .02) pitch.step(.02);
  pitch.render();
}

function checkSpacing(pitch) {
  const { allPlayers: players, scaleX, scaleY, ball, playerRadius: radius, ballRadius } = pitch;
  assert.ok(Number.isFinite(ball.x + ball.y + ball.z));
  for (let i = 0; i < players.length; i++) {
    const a = players[i];
    if (a.walkOffAlpha <= .02) continue;
    assert.ok(a.x >= 0 && a.x <= 100 && a.y >= 0 && a.y <= 100);
    for (let j = i + 1; j < players.length; j++) {
      const b = players[j];
      if (b.walkOffAlpha <= .02) continue;
      const dx = (a.x - b.x) * scaleX, dy = (a.y - b.y) * scaleY;
      // Include both outlines, a visible gap, and the stretched keeper.
      const minimum = radius * (a.diveTimer > 0 || b.diveTimer > 0 ? 2.5 : 2) + 4;
      if (dx * dx + dy * dy < minimum * minimum) {
        assert.fail(`${a.id} and ${b.id} crowded at ${pitch.W}x${pitch.H} in ${pitch.activeEvent?.data.event.type ?? 'open play'}`);
      }
    }
    if (ball.carrier) {
      assert.ok(Math.hypot((a.x - ball.x) * scaleX, (a.y - ball.y) * scaleY) >= radius + ballRadius + 1);
    }
  }
}

test('all formations and styles respect spacing from the first recorded lineup frame', () => {
  const shapes = Object.keys(data.formations);
  const styles = Object.keys(data.playstyles).filter(id => id === id.toLowerCase());
  const sizes = [[230, 256], [280, 300], [360, 440], [512, 528], [560, 320]];
  const lineup = id => data.formations[id].players.map(({ x, y, role }, i) => ({ id: String(i), x, y, role }));
  for (const [i, homeFormation] of shapes.entries()) {
    for (const [j, homePlaystyle] of styles.entries()) {
      const awayFormation = shapes[(i + j) % shapes.length];
      const awayPlaystyle = styles[(i + j) % styles.length];
      const pitch = createPitch({ homeFormation, awayFormation, homePlaystyle, awayPlaystyle }, ...sizes[(i + j) % sizes.length]);
      const recorded = { home: lineup(homeFormation), away: lineup(awayFormation) };
      pitch.setLineups(recorded);
      assert.equal(pitch.allPlayers.length, 22);
      checkSpacing(pitch);
      for (let frame = 0; frame < 100; frame++) {
        pitch.step(.02);
        checkSpacing(pitch);
      }
      pitch.render();
      assert.deepEqual(recorded, { home: lineup(homeFormation), away: lineup(awayFormation) });
    }
  }
});

test('recorded goals, saves and penalty outcomes animate toward the correct goal', () => {
  for (const team of ['home', 'away']) {
    for (const type of ['goal', 'own_goal', 'penalty_goal', 'shootout_goal']) {
      const pitch = createPitch({ homePlaystyle: 'Long-Ball Counter', awayPlaystyle: 'Wing Play' });
      play(pitch, { team, type });
      assert.ok(team === 'home' ? pitch.ball.y < 0 : pitch.ball.y > 100);
      assert.notEqual(pitch.nets[team === 'home' ? 'top' : 'bottom'].impactX, .5);
    }
    for (const type of ['save', 'penalty_missed', 'shootout_missed']) {
      const pitch = createPitch();
      play(pitch, { team, type });
      assert.equal(pitch.nets.top.impactX, .5);
      assert.equal(pitch.nets.bottom.impactX, .5);
      assert.ok(Math.abs(pitch.ball.x - 50) > 10);
      if (type === 'save') assert.ok(team === 'home' ? pitch.ball.y < 25 : pitch.ball.y > 75);
    }
  }
});

test('shootout goals clear the diving keeper and saves reach the keeper before the rebound', () => {
  for (const team of ['home', 'away']) {
    for (const seed of [2, 3]) {
      for (const type of ['shootout_goal', 'save']) {
        const pitch = createPitch({}, 280, 364);
        pitch.showEvent({ id: type, team, seed, type });
        const keeper = pitch.activeEvent.data.oppGK;
        let reachedShot = false;
        for (let frame = 0; frame < 150; frame++) {
          pitch.step(.02);
          if (pitch.activeEvent.stage !== 2) continue;
          const distance = Math.hypot((pitch.ball.x - keeper.x) * pitch.scaleX, (pitch.ball.y - keeper.y) * pitch.scaleY);
          if (type === 'shootout_goal') assert.ok(distance > pitch.playerRadius + pitch.ballRadius);
          if (!pitch.ball.inFlight) {
            if (type === 'save') assert.ok(distance < pitch.playerRadius * 1.5);
            reachedShot = true;
            break;
          }
        }
        assert.ok(reachedShot);
      }
    }
  }
});

test('fouls, cautions, straight reds and second yellows are distinct and dismissals survive seeking', () => {
  const pitch = createPitch();
  const player = pitch.players.home[1];
  pitch.setLineups({ home: [{ id: 'player-1', role: player.role, x: player.x, y: player.y }] });
  const actorId = 'player-1';
  play(pitch, { id: 'foul', type: 'foul', actorId }, 1.5);
  assert.equal(player.yellowCards, 0);
  assert.equal(pitch.floatingCards.length, 0);
  play(pitch, { id: 'yellow', type: 'yellow', actorId }, 1.2);
  assert.equal(player.yellowCards, 1);
  play(pitch, { id: 'dismissal', type: 'red', actorId, secondYellow: true }, 1.1);
  assert.deepEqual(pitch.floatingCards.map(card => card.type).slice(-2), ['yellow', 'red']);
  assert.equal(player.sentOff, false);
  for (let time = 0; time < 1; time += .02) pitch.step(.02);
  assert.equal(player.sentOff, true);
  pitch.restoreDiscipline([{ id: 'dismissal', type: 'red', team: 'home', actorId, seed: 5 }]);
  assert.equal(pitch.players.home.filter(player => !player.sentOff).length, 10);
  play(pitch, { id: 'away-red', type: 'red', team: 'away' }, 1.5);
  assert.equal(pitch.players.away.filter(player => !player.sentOff).length, 10);
});

test('joining a replayed minute can apply past cards while preserving the current incident and end of play', () => {
  const incident = (id, minute, type) => ({ id, minute, type, side: 'away', playerName: 'Player' });
  const clips = pitchTimeline([
    incident('first-yellow', 12, 'yellow_card'),
    incident('second-yellow', 35, 'red_card'),
    incident('save', 35, 'save'),
    incident('late-goal', 90, 'goal'),
  ], 90);
  assert.deepEqual(clips.map(clip => [clip.start, clip.end]), [[12, 19], [35, 38.5], [38.5, 42], [90, 92]]);
  assert.equal(clips[2].scene.team, 'home');
  const pitch = createPitch();
  pitch.restoreDiscipline(clips.filter(clip => clip.end <= 40).map(clip => clip.scene));
  assert.equal(pitch.players.away.filter(player => !player.sentOff).length, 10);
  assert.equal(pitch.activeEvent, null);
  pitch.restoreDiscipline(clips.map(clip => clip.scene));
  assert.equal(pitch.players.away.filter(player => !player.sentOff).length, 10);
});

test('an entire stack of markers separates on the first frame, even against a boundary', () => {
  for (const [width, height] of [[205, 256], [280, 290], [360, 320], [560, 510]]) {
    for (const [x, y] of [[50, 50], [50, 2], [3, 3], [96, 97]]) {
      const pitch = createPitch({ homeFormation: '3-2-2-3', awayFormation: '4-5-1',
        homePlaystyle: 'Gegenpress', awayPlaystyle: 'Ultra Low Block' }, width, height);
      for (const player of pitch.allPlayers) Object.assign(player, { x, y });
      pitch.resize();
      checkSpacing(pitch);
      for (let step = 0; step < 150; step++) {
        pitch.step(.024);
        checkSpacing(pitch);
      }
    }
  }
});

test('fast events preserve space through cuts, dismissals, keeper dives and mid-flight rotation', () => {
  const pitch = createPitch({ homeFormation: '5-4-1', awayFormation: '3-2-5', homePlaystyle: 'gegenpress' });
  const events = ['foul', 'yellow', 'goal', 'own_goal', 'red', 'save', 'penalty_goal', 'penalty_missed',
    'shootout_goal', 'shootout_missed'];
  for (const [i, type] of events.entries()) {
    const team = i % 2 === 0 ? 'away' : 'home';
    const event = Object.freeze({ id: type, seed: i, team, type });
    pitch.showEvent(event);
    checkSpacing(pitch);
    for (let frame = 0; frame < 140; frame++) {
      if (frame === 45 || frame === 86) {
        pitch.canvas.getBoundingClientRect = () => frame === 45 ? { width: 226, height: 324 } : { width: 460, height: 280 };
        pitch.resize();
        checkSpacing(pitch);
      }
      pitch.step(.02, .003);
      checkSpacing(pitch);
    }
    assert.equal(pitch.ballTrail.length, 0);
    pitch.render();
    pitch.endScene(false);
  }
  assert.equal(pitch.allPlayers.filter(player => player.sentOff).length, 1);
});

test('a compressed highlight keeps the recorded shot while limiting off-ball motion', () => {
  const pitch = createPitch({}, 360, 400);
  const before = pitch.allPlayers.map(({ x, y }) => ({ x, y }));
  pitch.showEvent({ id: 'goal', seed: 1, type: 'goal', team: 'home' });
  for (let step = 0; step < 120; step++) pitch.step(.02, .001);
  assert.ok(pitch.ball.y < 0);
  for (const [i, p] of pitch.allPlayers.entries()) {
    if (p.line !== 'GK') assert.ok(Math.hypot(p.x - before[i].x, p.y - before[i].y) < 5);
  }
});

test('full-time match results handle home and away wins, draws, and shootouts', () => {
  assert.deepEqual(matchResult({ home: 1, away: 2 }), { home: 'loss', away: 'win' });
  assert.deepEqual(matchResult({ home: 3, away: 1 }), { home: 'win', away: 'loss' });
  assert.deepEqual(matchResult({ home: 0, away: 0 }), { home: 'draw', away: 'draw' });
  assert.deepEqual(matchResult({ home: 2, away: 2 }, { home: 3, away: 4 }), { home: 'loss', away: 'win' });
  assert.deepEqual(matchResult({ home: 2, away: 1 }, { home: 3, away: 4 }), { home: 'win', away: 'loss' });
});
