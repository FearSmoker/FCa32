import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MINDSET_LABELS, PLAYSTYLES } from '../config/tactics';
import { TacticalPitchEngine } from '../graphics/TacticalPitchEngine';
import { highlightPhase, type PlaybackClip, visualRandom, visualSeed } from '../graphics/pitchTimeline';
import { tacticalData } from '../graphics/tacticalData';
import type { MatchEventItem, MatchReplay, TacticalStyle } from '../types/game';

export type PitchClock = () => { progress: number; settled: boolean; durationMs: number };
export type FriendlyPitchTactics = { formation?: string; playstyle?: string; mindset?: TacticalStyle };

const playstyleNames = new Map(Object.values(PLAYSTYLES).flat().map(([id, label]) => [id as string, label]));
const styleSeconds = { foul: 1.7, yellow: 2.5, red: 3.25, goal: 3.9, own_goal: 2.7, save: 3.4,
  penalty_goal: 2.4, penalty_missed: 2.4, shootout_goal: 2.4, shootout_missed: 2.4 };
const reduced = '(prefers-reduced-motion: reduce)';

export function GraphicalMatch({ match, clips, feed, clock, eventLabel, friendlyTactics }: {
  match: MatchReplay;
  clips: PlaybackClip[];
  feed: MatchEventItem[];
  clock: PitchClock;
  eventLabel: (item: MatchEventItem) => string;
  friendlyTactics?: FriendlyPitchTactics;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [activeEvent, setActiveEvent] = useState<MatchEventItem>();
  const presented = useRef(feed.length);
  const paintCue = useRef<(() => void) | null>(null);
  // Paint a new incident in the same commit as the scoreboard. Normal
  // animation frames interpolate within it, never into the next incident.
  useLayoutEffect(() => {
    presented.current = feed.length;
    paintCue.current?.();
  }, [feed.length]);
  // Room polling can send fresh object identities for an unchanged replay.
  // Only rebuild the canvas when its actual inputs change.
  const home = match.pitch?.home.lineup;
  const away = match.pitch?.away.lineup;
  const replay = useMemo(() => JSON.stringify({ clips, home, away }), [clips, home, away]);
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
    const input: { clips: PlaybackClip[]; home?: typeof home; away?: typeof away } = JSON.parse(replay);
    const timeline = input.clips;
    let engine: TacticalPitchEngine;
    try {
      engine = new TacticalPitchEngine(target, { homeFormation: homeShape, awayFormation: awayShape,
        homePlaystyle: homePlaystyle ?? 'mid_block', awayPlaystyle: awayPlaystyle ?? 'mid_block',
        horizontal: true,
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
    let lastClip = -2;
    let lastApplied = 0;
    let sceneTime = 0;

    function advance(seconds: number, motionRatio = 1) {
      const steps = Math.ceil(seconds / .024);
      for (let i = 0; i < steps; i++) engine.step(seconds / steps, seconds / steps * motionRatio);
    }

    function draw(now: number, force = false) {
      frame = 0;
      const { progress, settled, durationMs } = clock();
      const elapsed = lastTime ? Math.max(0, Math.min(.055, (now - lastTime) / 1000)) : 0;
      const speed = Math.min(3.6, 21000 / durationMs);
      let dirty = force || !lastTime;
      lastTime = now;
      // The same clock drives the score, timeline and pitch. Seeking past a clip only applies its persistent cards.
      const cursor = presented.current - 1;
      const clip = timeline[cursor];
      // Hold adjacent highlights until the next score update. Otherwise a
      // late timer can flash one frame of open play between two penalties.
      const adjacent = clip && clip.until >= (timeline[cursor + 1]?.at ?? 1) - 1e-8;
      const scene = clip && (progress < clip.until || adjacent) ? cursor : -1;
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
        const windowSeconds = (clip.until - clip.at) * durationMs / 1000;
        const fraction = Math.max(0, Math.min(1, (progress - clip.at) / (clip.until - clip.at)));
        // Compress the run-up first so a short highlight still has a
        // readable finish. Never rewind the ball on a speed change.
        const phase = highlightPhase(fraction, windowSeconds, elapsed, motion.matches);
        const position = styleSeconds[clip.scene.type] * phase;
        // Reduced motion shows the outcome as a single still.
        if (position > sceneTime) {
          // Short clips still hit every cue without making the entire team
          // sprint through several seconds of movement in a single frame.
          advance(position - sceneTime, Math.min(1, speed * windowSeconds / styleSeconds[clip.scene.type]));
          sceneTime = position;
          dirty = true;
        }
      } else if (!settled && !motion.matches && progress > 0) {
        advance(elapsed * speed);
        dirty = true;
      }
      if (dirty) engine.render();
      if (inViewport && !document.hidden && !settled) frame = requestAnimationFrame(draw);
    }

    function schedule() {
      if (!frame && inViewport && !document.hidden) frame = requestAnimationFrame(draw);
    }
    function refresh() {
      if (frame) cancelAnimationFrame(frame);
      draw(performance.now(), true);
    }
    paintCue.current = () => {
      if (inViewport && !document.hidden) refresh();
    };
    const resize = new ResizeObserver(() => {
      engine.resize();
      // On opening mid-match, seek before painting even the first frame.
      refresh();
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
    const darkScheme = matchMedia('(prefers-color-scheme: dark)');
    const colorPreference = document.querySelector('meta[name="color-scheme"]');
    function refreshColor() {
      const scheme = colorPreference?.getAttribute('content');
      engine.setLightPitch(scheme === 'light' || (scheme !== 'dark' && !darkScheme.matches));
      if (inViewport && !document.hidden) refresh();
      else engine.render();
    }
    const themeObserver = new MutationObserver(refreshColor);
    if (colorPreference) themeObserver.observe(colorPreference, { attributes: true, attributeFilter: ['content'] });
    darkScheme.addEventListener('change', refreshColor);
    refreshColor();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      paintCue.current = null;
      visibility.disconnect();
      themeObserver.disconnect();
      darkScheme.removeEventListener('change', refreshColor);
      resize.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [clock, replay, match.matchId, homeShape, awayShape, homePlaystyle, awayPlaystyle]);

  if (unavailable) return <p role="status">The graphical pitch is unavailable in this browser. The score and match timeline are available below.</p>;
  const kicks = feed.at(-1)?.type === 'shootout' ? feed.filter(event => event.type === 'shootout') : [];
  const caption = kicks.at(-1) ?? activeEvent;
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
            <strong>{side === 'home' ? match.homeTeamName : match.awayTeamName}</strong>
            <span>{taken.slice(-6).map(kick => <b key={kick.id} data-goal={Boolean(kick.scored)}
              aria-label={kick.scored ? 'Scored' : 'Missed'}>{kick.scored ? '✓' : '×'}</b>)}</span>
            <strong>{taken.filter(kick => kick.scored).length}</strong>
          </div>;
        })}
      </div>}
    </div>
    {caption && <div key={caption.id} className="graphical-event" data-active="true"
      data-goal={caption.type === 'goal' || caption.type === 'penalty_goal' || caption.type === 'own_goal'} aria-live="off">
      {caption ? <><strong>{caption.type === 'goal' ? 'Goal!' : eventLabel(caption)}</strong>
        <span>{caption.playerName || match[caption.side === 'home' ? 'homeTeamName' : 'awayTeamName']}{caption.type !== 'shootout' && ` · ${caption.minute}′`}</span></>
        : <span>Tactical animation · Recorded match events appear as they happen</span>}
    </div>}
  </figure>;
}

export default GraphicalMatch;
