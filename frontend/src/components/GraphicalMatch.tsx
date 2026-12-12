import { useEffect, useMemo, useRef, useState } from 'react';
import { MINDSET_LABELS, PLAYSTYLES } from '../config/tactics';
import { TacticalPitchEngine } from '../graphics/TacticalPitchEngine';
import { pitchTimeline, visualRandom, visualSeed } from '../graphics/pitchTimeline';
import tacticalData from '../graphics/tactics-data.json';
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
  const timeline = useMemo(() => pitchTimeline(events, Math.max(match.duration, events.at(-1)?.minute ?? 0)),
    [events, match.duration]);
  const homeFormation = friendlyTactics?.formation ?? match.homeTactics?.formation;
  const awayFormation = match.awayTactics?.formation;
  const homePlaystyle = playstyleNames.get(friendlyTactics?.playstyle ?? match.metrics.home.playstyle);
  const awayPlaystyle = playstyleNames.get(match.metrics.away.playstyle);
  const homeMindset = friendlyTactics?.mindset ?? match.pitch?.home.mindset;
  const awayMindset = match.pitch?.away.mindset;
  const homeShape = homeFormation && Object.hasOwn(tacticalData.formations, homeFormation) ? homeFormation : '4-3-3';
  const awayShape = awayFormation && Object.hasOwn(tacticalData.formations, awayFormation) ? awayFormation : '4-4-2';

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let engine: TacticalPitchEngine;
    try {
      engine = new TacticalPitchEngine(target, { homeFormation: homeShape, awayFormation: awayShape,
        homePlaystyle: homePlaystyle ?? 'Adaptive Mid Block', awayPlaystyle: awayPlaystyle ?? 'Adaptive Mid Block',
        random: visualRandom(visualSeed(match.matchId)) });
      engine.setLineups({ home: match.pitch?.home.lineup, away: match.pitch?.away.lineup });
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

    function advance(seconds: number) {
      while (seconds > .0001) {
        const step = Math.min(.024, seconds);
        engine.step(step);
        seconds -= step;
      }
    }

    function draw(now: number) {
      frame = 0;
      const { minute, settled, durationMs } = clock();
      const elapsed = lastTime ? Math.min(.055, (now - lastTime) / 1000) : 0;
      lastTime = now;
      // The same clock drives the score, timeline and pitch. Seeking past a clip only applies its persistent cards.
      while (cursor + 1 < timeline.length && timeline[cursor + 1].start <= minute) cursor++;
      while (cursor >= 0 && timeline[cursor].start > minute) cursor--;
      const clip = timeline[cursor];
      const scene = !settled && clip && minute < clip.end ? cursor : -1;
      const completed = scene < 0 ? cursor + 1 : scene;
      if (completed > lastApplied) {
        engine.restoreDiscipline(timeline.slice(lastApplied, completed).map(entry => entry.scene));
        lastApplied = completed;
      }
      if (scene !== lastClip) {
        engine.endScene();
        if (scene >= 0) engine.showEvent(clip.scene);
        sceneTime = 0;
        lastClip = scene;
        setActiveEvent(scene >= 0 ? clip.item : undefined);
      }
      if (scene >= 0) {
        const progress = (minute - clip.start) / (clip.end - clip.start);
        const position = motion.matches ? styleSeconds[clip.scene.type] * (progress < .5 ? 0 : .7)
          : styleSeconds[clip.scene.type] * progress;
        // Reduced motion renders a pair of stills. It never runs interpolated movement.
        if (position > sceneTime) {
          advance(position - sceneTime);
          sceneTime = position;
        }
      } else if (!settled && !motion.matches && minute > 0) {
        advance(elapsed * Math.min(3.6, 21000 / durationMs));
      }
      engine.render();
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
  }, [clock, timeline, match.matchId, match.pitch, homeShape, awayShape, homePlaystyle, awayPlaystyle]);

  if (unavailable) return <p role="status">The graphical pitch is unavailable in this browser. The score and match timeline are available below.</p>;
  return <figure className="graphical-match">
    <figcaption className="graphical-lineups">
      <div data-side="home">
        <strong>{match.homeTeamName}</strong>
        <span>{[homeFormation, homeMindset && MINDSET_LABELS[homeMindset], homePlaystyle].filter(Boolean).join(' · ') || 'Tactics unavailable'}</span>
      </div>
      <div data-side="away">
        <strong>{match.awayTeamName}</strong>
        <span>{[awayFormation, awayMindset && MINDSET_LABELS[awayMindset], awayPlaystyle].filter(Boolean).join(' · ') || 'Tactics unavailable'}</span>
      </div>
    </figcaption>
    <canvas ref={canvas} role="img" aria-label={`Graphical football pitch for ${match.homeTeamName} versus ${match.awayTeamName}`} />
    <div className="graphical-event" aria-live="off">
      {activeEvent ? <><strong>{eventLabel(activeEvent)}</strong> <span>{activeEvent.playerName || match[activeEvent.side === 'home' ? 'homeTeamName' : 'awayTeamName']}</span></>
        : <span>Tactical animation · Recorded match events appear as they happen</span>}
    </div>
  </figure>;
}

export default GraphicalMatch;
