import assert from 'node:assert/strict';
import test from 'node:test';
import { TacticalPitchEngine } from '../../frontend/src/graphics/TacticalPitchEngine.js';
import { pitchTimeline } from '../../frontend/src/graphics/pitchTimeline.ts';
import { matchResult } from '../../frontend/src/config/matchResult.ts';
import { tacticalData as data } from '../../frontend/src/graphics/tacticalData.ts';
import { ADDITIONAL_PLAYSTYLES } from '../../frontend/src/config/tacticalPlaystyles.ts';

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

test('all supplied pitch shapes and tactical profiles keep 22 moving players within finite coordinates', () => {
  for (const formation of Object.keys(data.formations)) {
    for (const style of ['mid_block', ...Object.keys(ADDITIONAL_PLAYSTYLES)]) {
      const pitch = createPitch({ homeFormation: formation, awayFormation: formation, homePlaystyle: style, awayPlaystyle: style });
      for (let time = 0; time < 2; time += .04) pitch.step(.04);
      pitch.render();
      assert.equal(pitch.allPlayers.length, 22);
      assert.ok(pitch.allPlayers.every(player => Number.isFinite(player.x) && Number.isFinite(player.y)));
      assert.ok(Number.isFinite(pitch.ball.x) && Number.isFinite(pitch.ball.y));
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

test('close pressing resolves overlapping markers on narrow and wide pitches', () => {
  for (const [width, height] of [[280, 290], [360, 320], [560, 510]]) {
    const pitch = createPitch({ homeFormation: '3-2-2-3', awayFormation: '4-5-1',
      homePlaystyle: 'Gegenpress', awayPlaystyle: 'Ultra Low Block' }, width, height);
    const players = pitch.allPlayers;
    for (const player of players.slice(5, 16)) Object.assign(player, { x: 50, y: 50 });
    for (let step = 0; step < 150; step++) {
      pitch.step(.024);
      if (step < 12) continue;
      for (let i = 0; i < players.length; i++) {
        for (const opponent of players.slice(i + 1)) {
          const dx = (players[i].x - opponent.x) * pitch.scaleX;
          const dy = (players[i].y - opponent.y) * pitch.scaleY;
          assert.ok(Math.hypot(dx, dy) >= 2 * pitch.playerRadius - .5);
        }
      }
    }
  }
});

test('full-time match results handle home and away wins, draws, and shootouts', () => {
  assert.deepEqual(matchResult({ home: 1, away: 2 }), { home: 'loss', away: 'win' });
  assert.deepEqual(matchResult({ home: 3, away: 1 }), { home: 'win', away: 'loss' });
  assert.deepEqual(matchResult({ home: 0, away: 0 }), { home: 'draw', away: 'draw' });
  assert.deepEqual(matchResult({ home: 2, away: 2 }, { home: 3, away: 4 }), { home: 'loss', away: 'win' });
  assert.deepEqual(matchResult({ home: 2, away: 1 }, { home: 3, away: 4 }), { home: 'win', away: 'loss' });
});
