import assert from 'node:assert/strict';
import test from 'node:test';
import { TacticalPitchEngine } from '../../frontend/src/graphics/TacticalPitchEngine.js';
import { highlightPhase, pitchTimeline, playbackSchedule } from '../../frontend/src/graphics/pitchTimeline.ts';
import { PLAYBACK_SPEEDS } from '../../frontend/src/config/playback.ts';
import { formatMatchRecord, matchResult } from '../../frontend/src/config/matchResult.ts';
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

test('horizontal pitch keeps the canvas size and match coordinates through resize and shootout', () => {
  const pitch = createPitch({ horizontal: true }, 380, 240);
  assert.equal(pitch.W, 240);
  assert.equal(pitch.H, 380);
  assert.equal(pitch.canvas.width, 380);
  assert.equal(pitch.canvas.height, 240);
  checkSpacing(pitch);
  play(pitch, { type: 'shootout_goal', team: 'away' });
  assert.ok(pitch.ball.y > 100);
  pitch.canvas.getBoundingClientRect = () => ({ width: 560, height: 350 });
  pitch.resize();
  pitch.render();
  assert.equal(pitch.canvas.width, 560);
  assert.equal(pitch.canvas.height, 350);
  assert.ok(pitch.ball.y > 100);
  checkSpacing(pitch);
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

test('score, feed and pitch have separate cues for crowded minutes and the final whistle', () => {
  const events = [[14, 'yellow_card'], [44, 'save'], [45, 'red_card'], [45, 'goal'],
    [46, 'foul'], [89, 'goal'], [90, 'penalty_missed'], [90, 'goal']].map(([minute, type], i) =>
    Object.freeze({ minute, type, side: 'home', id: String(i) }));
  const { clips, minuteAt } = playbackSchedule(events, 90);
  const half = playbackSchedule(events.slice(0, 4), 45);
  assert.equal(minuteAt(.5), 45);
  assert.equal(minuteAt(1), 90);
  assert.equal(clips.filter(clip => clip.at <= .5).length, 4);
  assert.equal(clips.at(-1).until, 1);
  for (const [i, clip] of clips.entries()) {
    assert.equal(minuteAt(clip.at), events[i].minute);
    assert.ok(clip.until > clip.at && clip.until <= (clips[i + 1]?.at ?? 1));
    if (i < 4) assert.ok(Math.abs(half.clips[i].at / 2 - clip.at) < 1e-9);
  }
  const empty = playbackSchedule([], 90);
  assert.equal(empty.minuteAt(.25), 22);
  assert.equal(empty.minuteAt(.5), 45);
  assert.equal(empty.minuteAt(1), 90);
});

test('Ultra shows each kick at 30 Hz after 90 or 120 minutes, including long sudden death', () => {
  const duration = PLAYBACK_SPEEDS.ultra.durationMs;
  for (const minutes of [90, 120]) {
    for (const count of [6, 10, 16, 30, 40, 60]) {
      const events = [{ id: 'late', minute: minutes, type: 'goal', side: 'home' },
        ...Array.from({ length: count }, (_, i) => ({ id: String(i), minute: minutes + i + 1,
          type: 'shootout', side: i % 2 ? 'away' : 'home', scored: i % 3 !== 0 }))];
      const { clips, minuteAt } = playbackSchedule(events, minutes);
      assert.equal(clips.at(-1).until, 1);
      for (const clip of clips) {
        assert.equal(minuteAt(clip.at), clip.item.minute);
        assert.equal(minuteAt(clip.at - 1e-8) < clip.item.minute, true);
        assert.equal(highlightPhase(0, 1, .016, true), .72);
        const seconds = (clip.until - clip.at) * duration / 1000;
        for (let offset = 0; offset < 10; offset++) {
          let phase = 0;
          for (let t = (offset / 10) / 30; t < seconds; t += 1 / 30) {
            phase = highlightPhase(t / seconds, seconds, 1 / 30, false);
          }
          assert.ok(phase >= .72, 'the last available frame shows the outcome');
        }
      }
    }
  }
});

test('one paint displays the recorded outcome when a short clip cannot show the whole run-up', () => {
  for (const [type, seconds] of Object.entries({ goal: 3.9, save: 3.4, penalty_goal: 2.4, penalty_missed: 2.4,
    shootout_goal: 2.4, shootout_missed: 2.4, yellow: 2.5, red: 3.25, foul: 1.7 })) {
    const pitch = createPitch({}, 265, 320);
    const phase = highlightPhase(.1, .04, 1 / 30, false);
    pitch.showEvent({ type, id: type, seed: 1, team: 'home', secondYellow: type === 'red' });
    const steps = Math.ceil(seconds * phase / .024);
    for (let i = 0; i < steps; i++) pitch.step(seconds * phase / steps, .04 / steps);
    checkSpacing(pitch);
    if (type.endsWith('goal')) assert.ok(pitch.ball.y < 0);
    if (type.endsWith('missed')) assert.ok(Math.abs(pitch.ball.x - 50) > 10);
    if (type === 'red') assert.ok(pitch.activeEvent.data.fouler.sentOff);
    if (type === 'yellow') assert.equal(pitch.activeEvent.data.fouler.yellowCards, 1);
    if (type === 'foul') assert.equal(pitch.activeEvent.stage, 1);
    if (type === 'save') assert.equal(pitch.activeEvent.stage, 3);
  }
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

test('the sticker match record uses singular labels only for one', () => {
  assert.equal(formatMatchRecord(1, 1, 1), '1 win, 1 draw and 1 loss');
  assert.equal(formatMatchRecord(0, 0, 0), '0 wins, 0 draws and 0 losses');
  assert.equal(formatMatchRecord(2, 3, 4), '2 wins, 3 draws and 4 losses');
  assert.equal(formatMatchRecord(7, 0, 1), '7 wins, 0 draws and 1 loss');
});
