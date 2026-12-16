import { useEffect, useMemo, useRef, useState } from 'react';
import { MINDSET_LABELS, PLAYSTYLES } from '../config/tactics';
import { TacticalPitchEngine } from '../graphics/TacticalPitchEngine';
import { pitchTimeline, visualRandom, visualSeed } from '../graphics/pitchTimeline';
import { tacticalData } from '../graphics/tacticalData';
import type { MatchEventItem, MatchReplay, TacticalStyle } from '../types/game';

export type PitchClock = () => { minute: number; settled: boolean; durationMs: number };
export type FriendlyPitchTactics = { formation?: string; playstyle?: string; mindset?: TacticalStyle };

const playstyleNames = new Map(Object.values(PLAYSTYLES).flat().map(([id, label]) => [id as string, label]));
const styleSeconds = { foul: 1.7, yellow: 2.5, red: 3.25, goal: 3.9, own_goal: 2.7, save: 3.4,
  penalty_goal: 2.4, penalty_missed: 2.4, shootout_goal: 2.4, shootout_missed: 2.4 };
const reduced = '(prefers-reduced-motion: reduce)';

export function GraphicalMatch({ match, events, clock, eventLabel, friendlyTactics }: {
  match: MatchReplay;
  events: MatchEventItem[];
  clock: PitchClock;
  eventLabel: (item: MatchEventItem) => string;
  friendlyTactics?: FriendlyPitchTactics;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [activeEvent, setActiveEvent] = useState<MatchEventItem>();
  const lastMinute = Math.max(1, match.duration, events.at(-1)?.minute ?? 0);
  // Room polling can send fresh object identities for an unchanged replay.
  // Only rebuild the canvas when its actual inputs change.
  const home = match.pitch?.home.lineup;
  const away = match.pitch?.away.lineup;
  const replay = useMemo(() => JSON.stringify({ events, home, away }), [events, home, away]);
  const homeFormation = friendlyTactics?.formation ?? match.homeTactics?.formation;
  const awayFormation = match.awayTactics?.formation;
  const homePlaystyle = friendlyTactics?.playstyle ?? match.metrics.home.playstyle;
  const awayPlaystyle = match.metrics.away.playstyle;
  const homeMindset = friendlyTactics?.mindset ?? match.pitch?.home.mindset;
  const awayMindset = match.pitch?.away.mindset;
  const homeShape = homeFormation && Object.hasOwn(tacticalData.formations, homeFormation) ? homeFormation : '4-3-3';
  const awayShape = awayFormation && Object.hasOwn(tacticalData.formations, awayFormation) ? awayFormation : '4-4-2';

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const input: { events: MatchEventItem[]; home?: typeof home; away?: typeof away } = JSON.parse(replay);
    const timeline = pitchTimeline(input.events, lastMinute);
    let engine: TacticalPitchEngine;
    try {
      engine = new TacticalPitchEngine(target, { homeFormation: homeShape, awayFormation: awayShape,
        homePlaystyle: homePlaystyle ?? 'mid_block', awayPlaystyle: awayPlaystyle ?? 'mid_block',
        random: visualRandom(visualSeed(match.matchId)) });
      engine.setLineups(input);
    } catch {
      setUnavailable(true);
      return;
    }
    const motion = window.matchMedia(reduced);
    let frame = 0;
    let inViewport = false;
    let lastTime = 0;
    let cursor = -1;
    let lastClip = -2;
    let lastApplied = 0;
    let sceneTime = 0;

    function advance(seconds: number, motionRatio = 1) {
      const steps = Math.ceil(seconds / .024);
      for (let i = 0; i < steps; i++) engine.step(seconds / steps, seconds / steps * motionRatio);
    }

    function draw(now: number) {
      frame = 0;
      const { minute, settled, durationMs } = clock();
      const elapsed = lastTime ? Math.min(.055, (now - lastTime) / 1000) : 0;
      const speed = Math.min(3.6, 21000 / durationMs);
      let dirty = !lastTime;
      lastTime = now;
      // The same clock drives the score, timeline and pitch. Seeking past a clip only applies its persistent cards.
      while (cursor + 1 < timeline.length && timeline[cursor + 1].start <= minute) cursor++;
      while (cursor >= 0 && timeline[cursor].start > minute) cursor--;
      const clip = timeline[cursor];
      const shootout = clip?.item.type === 'shootout';
      const scene = clip && (shootout || (!settled && minute < clip.end)) ? cursor : -1;
      const completed = scene < 0 ? cursor + 1 : scene;
      if (completed > lastApplied) {
        dirty = true;
        engine.restoreDiscipline(timeline.slice(lastApplied, completed).map(entry => entry.scene));
        lastApplied = completed;
      }
      if (scene !== lastClip) {
        dirty = true;
        engine.endScene(scene < 0 && !settled);
        if (scene >= 0) engine.showEvent(clip.scene);
        sceneTime = 0;
        lastClip = scene;
        setActiveEvent(scene >= 0 ? clip.item : undefined);
      }
      if (scene >= 0) {
        const windowSeconds = (clip.end - clip.start) * durationMs / (1000 * lastMinute);
        const progress = settled ? 1 : Math.min(1, (minute - clip.start) / (clip.end - clip.start));
        // At Ultra speed one kick can be shorter than a display frame.
        // Prefer its outcome over flashing only the run-up.
        const phase = shootout && windowSeconds < .07 ? .72 : motion.matches ? (progress < .5 ? 0 : .7) : progress;
        const position = styleSeconds[clip.scene.type] * phase;
        // Reduced motion renders a pair of stills. It never runs interpolated movement.
        if (position > sceneTime) {
          // Short clips still hit every cue without making the entire team
          // sprint through several seconds of movement in a single frame.
          advance(position - sceneTime, Math.min(1, speed * windowSeconds / styleSeconds[clip.scene.type]));
          sceneTime = position;
          dirty = true;
        }
      } else if (!settled && !motion.matches && minute > 0) {
        advance(elapsed * speed);
        dirty = true;
      }
      if (dirty) engine.render();
      if (inViewport && !document.hidden && !settled) frame = requestAnimationFrame(draw);
    }

    function schedule() {
      if (!frame && inViewport && !document.hidden) frame = requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(() => {
      engine.resize();
      engine.render();
      schedule();
    });
    resize.observe(target);
    function onVisibility() {
      if (inViewport && !document.hidden) schedule();
      else {
        cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
      }
    }
    const visibility = new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting;
      onVisibility();
    });
    visibility.observe(target);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      visibility.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [clock, replay, lastMinute, match.matchId, homeShape, awayShape, homePlaystyle, awayPlaystyle]);

  if (unavailable) return <p role="status">The graphical pitch is unavailable in this browser. The score and match timeline are available below.</p>;
  const kicks = activeEvent?.type === 'shootout'
    ? events.slice(0, events.findIndex(event => event.id === activeEvent.id) + 1).filter(event => event.type === 'shootout')
    : [];
  return <figure className="graphical-match">
    <figcaption className="graphical-lineups">
      {([
        ['home', match.homeTeamName, homeFormation, homeMindset, homePlaystyle],
        ['away', match.awayTeamName, awayFormation, awayMindset, awayPlaystyle],
      ] as const).map(([side, name, formation, mindset, playstyle]) => (
        <div key={side} data-side={side}>
          <strong>{name}</strong>
          <span className="graphical-plan">
            {formation && <b>{formation}</b>}
            {mindset && MINDSET_LABELS[mindset]}
            {!formation && !mindset && !playstyleNames.has(playstyle) && 'Tactics unavailable'}
          </span>
          <span>{playstyleNames.get(playstyle)}</span>
        </div>
      ))}
    </figcaption>
    <div className="graphical-pitch">
      <canvas ref={canvas} role="img" aria-label={`Graphical football pitch for ${match.homeTeamName} versus ${match.awayTeamName}`} />
      {kicks.length > 0 && <div className="graphical-kicks">
        {(['home', 'away'] as const).map(side => {
          const taken = kicks.filter(kick => kick.side === side);
          return <div key={side} data-side={side}>
            <strong>{side === 'home' ? match.homeTeamCode : match.awayTeamCode}</strong>
            <span>{taken.slice(-6).map(kick => <b key={kick.id} data-goal={Boolean(kick.scored)}
              aria-label={kick.scored ? 'Scored' : 'Missed'}>{kick.scored ? '✓' : '×'}</b>)}</span>
            <strong>{taken.filter(kick => kick.scored).length}</strong>
          </div>;
        })}
      </div>}
    </div>
    <div className="graphical-event" aria-live="off">
      {activeEvent ? <><strong>{eventLabel(activeEvent)}</strong> <span>{activeEvent.playerName || match[activeEvent.side === 'home' ? 'homeTeamName' : 'awayTeamName']}</span></>
        : <span>Tactical animation · Recorded match events appear as they happen</span>}
    </div>
  </figure>;
}

export default GraphicalMatch;
