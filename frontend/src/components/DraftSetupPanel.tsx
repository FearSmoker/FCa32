import { useState } from 'react';
import { Lock } from 'lucide-react';
import { gameApi } from '../api';
import { FORMATION_LIST, TACTICAL_STYLES } from '../config/brand';
import { MINDSET_LABELS, PLAYSTYLES, SIMULATION_PRESETS } from '../config/tactics';
import { useGame } from '../state/GameContext';
import type { DraftSession, SimulationPreset } from '../types/game';
import { TacticalPitch } from './pitch/TacticalPitch';

export function DraftSetupPanel({ draft }: { draft: DraftSession }) {
  const { busyAction, lockDraftSetup, t } = useGame();
  const [teamName, setTeamName] = useState(draft.teamName ?? 'My XI');
  const [formation, setFormation] = useState(draft.formation);
  const [style, setStyle] = useState(draft.style);
  const [playstyle, setPlaystyle] = useState(draft.playstyle ?? PLAYSTYLES[draft.style][0][0]);
  const [simulationPreset, setSimulationPreset] = useState(draft.simulationPreset ?? 'realistic');
  const showPreset = Boolean(gameApi.getPractice && !draft.friendRoomCode);

  return <div className="draft-setup-layout">
    <section className="surface-card panel-card draft-controls" aria-labelledby="draft-setup-title">
      <h1 id="draft-setup-title" className="font-display">Set up your XI</h1>
      <form className="draft-setup-form" onSubmit={event => {
        event.preventDefault();
        if (!busyAction && teamName.trim()) {
          void lockDraftSetup({
            teamName: draft.historicalClub ? undefined : teamName.trim(), formation, style, playstyle,
            simulationPreset: showPreset ? simulationPreset : undefined,
          });
        }
      }}>
        <label className="room-inputs">
          <span className="section-kicker">Team name</span>
          <input maxLength={40} required value={teamName} disabled={busyAction} readOnly={draft.historicalClub}
            onChange={event => setTeamName(event.target.value)} />
        </label>
        <fieldset className="draft-setup-options" disabled={busyAction}>
          <legend className="section-kicker">{t('draft.formation')}</legend>
          <div className="formation-grid">
            {FORMATION_LIST.map(id => (
              <button key={id} type="button" className="option-chip" aria-pressed={formation === id}
                onClick={() => setFormation(id)}>{id}</button>
            ))}
          </div>
        </fieldset>
        <fieldset className="draft-setup-options" disabled={busyAction}>
          <legend className="section-kicker">Mindset</legend>
          <div className="mindset-grid">
            {TACTICAL_STYLES.map(option => (
              <button key={option.id} type="button" className="option-chip" title={option.hint}
                aria-pressed={style === option.id} onClick={() => {
                  if (style === option.id) return;
                  setStyle(option.id);
                  setPlaystyle(PLAYSTYLES[option.id][0][0]);
                }}>{MINDSET_LABELS[option.id]}</button>
            ))}
          </div>
        </fieldset>
        <div className="room-inputs">
          <label htmlFor="draft-playstyle"><span className="section-kicker">Playstyle</span></label>
          <select id="draft-playstyle" value={playstyle} disabled={busyAction}
            onChange={event => setPlaystyle(event.target.value)}>
            {PLAYSTYLES[style].map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        {showPreset && <div className="room-inputs">
          <label htmlFor="draft-simulation-preset"><span className="section-kicker">Simulation preset</span></label>
          <select id="draft-simulation-preset" value={simulationPreset} disabled={busyAction}
            onChange={event => setSimulationPreset(event.target.value as SimulationPreset)}>
            {Object.entries(SIMULATION_PRESETS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>}
        <p className="draft-setup-note">These choices stay fixed for this draft once you lock setup.</p>
        <button type="submit" className="btn btn-primary" disabled={busyAction || !teamName.trim()}>
          <Lock size={16} aria-hidden="true" /> {busyAction ? 'Locking setup…' : 'Lock setup'}
        </button>
      </form>
    </section>
    <section className="pitch-column draft-setup-preview" aria-label="Formation preview">
      <div className="pitch-telemetry-ribbon">
        <span>Formation preview</span>
        <span className="pos-pill">{formation}</span>
      </div>
      <div inert>
        <TacticalPitch competition={draft.competition} formation={formation} slots={[]} />
      </div>
    </section>
  </div>;
}
