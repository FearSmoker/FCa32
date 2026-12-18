import { PLAYBACK_SPEEDS } from '../config/playback.ts';
import type { MatchEventItem } from '../types/game';
import type { PitchEvent, PitchEventType } from './TacticalPitchEngine';

const eventTypes: Record<Exclude<MatchEventItem['type'], 'shootout'>, PitchEventType> = {
  goal: 'goal', own_goal: 'own_goal', save: 'save', yellow_card: 'yellow', red_card: 'red',
  penalty_goal: 'penalty_goal', penalty_missed: 'penalty_missed', foul: 'foul',
};

export function visualSeed(value: string) {
  let seed = 2166136261;
  for (const character of value) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  return seed >>> 0;
}

export function visualRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function pitchTimeline(events: MatchEventItem[], lastMinute: number) {
  const clips = events.map(item => {
    return { item, start: item.minute, end: item.minute, scene: {
      id: item.id,
      type: item.type === 'shootout' ? (item.scored ? 'shootout_goal' : 'shootout_missed') : eventTypes[item.type],
      // A save is credited to the keeper. The animation starts on the shooting side.
      team: item.type === 'save' ? (item.side === 'home' ? 'away' : 'home') : item.side,
      actorId: item.type === 'save' ? undefined : item.cardId,
      actorName: item.playerName,
      keeperId: item.type === 'save' ? item.cardId : undefined,
      assistId: item.assistCardId, assistName: item.assistPlayerName, secondYellow: item.secondYellow,
      seed: visualSeed(item.cardId ?? item.id),
    } satisfies PitchEvent };
  });
  // Several events can share a minute. Give each its own visual window, in match order.
  for (let first = 0; first < clips.length;) {
    const minute = clips[first].item.minute;
    let next = first + 1;
    while (next < clips.length && clips[next].item.minute === minute) next++;
    const window = Math.min(7, (clips[next]?.item.minute ?? lastMinute + 2) - minute) / (next - first);
    for (let i = first; i < next; i++) {
      clips[i].start = minute + (i - first) * window;
      clips[i].end = minute + (i - first + 1) * window;
    }
    first = next;
  }
  return clips;
}

// Wall time is a fraction of the existing playback duration. The scoreboard,
// event feed and canvas all use the same schedule, even with graphics closed.
// Changing speeds therefore preserves the current clip and its progress.
export function playbackSchedule(events: MatchEventItem[], duration: number) {
  const minutes = Math.max(1, duration);
  const clips = pitchTimeline(events, Math.max(minutes, events.at(-1)?.minute ?? 0))
    .map(clip => ({ ...clip, at: 0, until: 0 }));
  const kicks = events.filter(event => event.type === 'shootout').length;
  // Budget against the shortest playback. Use the same fractions at every
  // speed so seeking, switching matches and opening the pitch cannot shift time.
  const ultra = PLAYBACK_SPEEDS.ultra.durationMs * Math.min(1, minutes / 90);
  // Normally reserve up to 40% for kicks. Long sudden death can borrow more,
  // without starving the pre-shootout events of their own frames.
  const eventShare = .95; // Keep some clock time for kick-off and open play.
  const floor = Math.min(45 / ultra, eventShare / Math.max(1, clips.length));
  const available = Math.max(0, 1 - (clips.length - kicks) * floor / eventShare);
  const shootout = Math.min(available, Math.max(kicks * floor, Math.min(.4, kicks * 110 / ultra)));
  const play = 1 - shootout;
  const ticks = [0];
  let index = 0;
  let from = 0;

  // A practice friendly resumes at exactly 50%. A knockout with a shootout
  // can spread a burst of extra-time incidents over the whole match budget.
  const stops = minutes === 90 && !kicks ? [45, 90] : [minutes];
  for (const stop of stops) {
    const first = index;
    while (index < clips.length - kicks && clips[index].item.minute <= stop) index++;
    const base = play * from / minutes;
    const end = play * stop / minutes;
    const budget = end - base;
    const unit = budget / (stop - from);
    const windows = clips.slice(first, index).map((clip, i, group) => {
      const next = group[i + 1]?.item.minute ?? stop;
      const target = clip.scene.type === 'foul' ? 45 : clip.scene.type === 'yellow' ? 60 : 85;
      return { clip, next, minimum: target / ultra };
    });
    // Reserve a frame for each event first, then give shots and cards more
    // time. Compress only the excess in longer gaps to fund crowded minutes.
    const eventBudget = budget * eventShare;
    const minimumFrame = Math.min(floor, eventBudget / Math.max(1, windows.length));
    const reserve = windows.reduce((sum, w) => sum + w.minimum, 0);
    if (reserve > eventBudget) {
      const baseTime = minimumFrame * windows.length;
      const ratio = (eventBudget - baseTime) / (reserve - baseTime);
      for (const w of windows) w.minimum = minimumFrame + (w.minimum - minimumFrame) * ratio;
    }
    const lead = ((windows[0]?.clip.item.minute ?? stop) - from) * unit;
    let spare = lead, minimum = 0;
    for (const w of windows) {
      minimum += w.minimum;
      spare += Math.max(0, (w.next - w.clip.item.minute) * unit - w.minimum);
    }
    const scale = spare > 0 ? (budget - minimum) / spare : 0;
    const mark = (a: number, b: number, start: number, finish: number) => {
      for (let m = a + 1; m < b; m++) ticks[m] = start + (finish - start) * (m - a) / (b - a);
      if (a < b) ticks[b] = finish;
    };
    let time = base + lead * scale;
    mark(from, windows[0]?.clip.item.minute ?? stop, base, time);
    for (const { clip, next, minimum } of windows) {
      const span = (next - clip.item.minute) * unit;
      const finish = Math.min(end, time + minimum + Math.max(0, span - minimum) * scale);
      clip.at = time;
      clip.until = Math.min(finish, time + Math.max(minimum, (clip.end - clip.start) * unit));
      mark(clip.item.minute, next, time, finish);
      time = finish;
    }
    from = stop;
  }

  for (let k = 0; k < kicks; k++) {
    const clip = clips[index + k];
    clip.at = play + shootout * k / kicks;
    clip.until = k + 1 === kicks ? 1 : play + shootout * (k + 1) / kicks;
    ticks[clip.item.minute] = clip.at;
  }

  function minuteAt(progress: number) {
    let low = 0, high = ticks.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (ticks[mid] <= progress) low = mid;
      else high = mid;
    }
    return low;
  }
  return { clips, minuteAt };
}

export type PlaybackClip = ReturnType<typeof playbackSchedule>['clips'][number];

// Every animation has reached its recorded outcome by 72% of its run time.
// If only one paint is likely to remain, make it count, even after a slow frame.
export function highlightPhase(fraction: number, seconds: number, frameSeconds: number, reduced: boolean) {
  const outcome = .72;
  if (reduced) return outcome;
  const lead = Math.min(.32, Math.max(0, (.24 - seconds) * 2));
  const phase = lead + (1 - lead) * fraction;
  const remaining = (1 - fraction) * seconds;
  // Leave headroom for jitter on a 30 Hz device and for the next cue's
  // score update. At a very low frame rate, prioritise the result.
  const lastPaint = Math.max(.05, frameSeconds * 1.6);
  return remaining <= lastPaint ? Math.max(phase, outcome) : phase;
}
