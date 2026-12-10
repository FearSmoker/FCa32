import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../config/playback';

const speeds = Object.keys(PLAYBACK_SPEEDS) as PlaybackSpeed[];

export function PlaybackSpeedSelect({ speed, onChange, label = 'Playback speed', disabled }: {
  speed: PlaybackSpeed;
  onChange: (speed: PlaybackSpeed) => void;
  label?: string;
  disabled?: boolean;
}) {
  return <label className="playback-speed">
    <span>{label}</span>
    <select value={speed} onChange={event => onChange(event.target.value as PlaybackSpeed)} disabled={disabled}>
      {speeds.map(value => <option key={value} value={value}>{PLAYBACK_SPEEDS[value].label}</option>)}
    </select>
  </label>;
}
