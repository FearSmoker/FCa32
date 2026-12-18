import type { MatchPitchTeam } from '../types/game';

export type PitchEventType = 'goal' | 'own_goal' | 'save' | 'yellow' | 'red' | 'foul' |
  'penalty_goal' | 'penalty_missed' | 'shootout_goal' | 'shootout_missed';

export interface PitchEvent {
  id: string;
  type: PitchEventType;
  team: 'home' | 'away';
  actorId?: string;
  actorName?: string;
  keeperId?: string;
  assistId?: string;
  assistName?: string;
  secondYellow?: boolean;
  seed: number;
}

export class TacticalPitchEngine {
  constructor(canvas: HTMLCanvasElement, options: {
    homeFormation: string;
    awayFormation: string;
    homePlaystyle: string;
    awayPlaystyle: string;
    random: () => number;
    horizontal?: boolean;
  });
  resize(): void;
  setLightPitch(light: boolean): void;
  render(): void;
  step(seconds: number, motionSeconds?: number): void;
  setLineups(lineups?: { home?: MatchPitchTeam['lineup']; away?: MatchPitchTeam['lineup'] }): void;
  restoreDiscipline(events: PitchEvent[]): void;
  showEvent(event: PitchEvent): void;
  endScene(resumePlay?: boolean): void;
}
