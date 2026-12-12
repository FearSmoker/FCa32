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
      assistId: item.assistCardId, secondYellow: item.secondYellow,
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
