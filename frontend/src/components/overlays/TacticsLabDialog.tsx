import { userFacingError } from '../../api/userFacingError';
import { useCallback, useEffect, useState } from 'react';
import { gameApi } from '../../api';
import { MINDSET_LABELS, PLAYSTYLES } from '../../config/tactics';
import { DEFAULT_PLAYBACK_SPEED, PLAYBACK_SPEEDS, type PlaybackSpeed } from '../../config/playback';
import type { PracticeRequest, PracticeResponse } from '../../types/api';
import type { DraftSession, FormationId, TacticalStyle } from '../../types/game';
import { MatchClock } from '../MatchPlayback';
import { PlaybackSpeedSelect } from '../PlaybackSpeedSelect';
import { AppDialog } from './AppDialog';

const percent = (value: number) => Math.round(value * 100) + '%';

export function TacticsLabDialog({ session, onClose }: { session: DraftSession; onClose: () => void }) {
  const [data, setData] = useState<PracticeResponse>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [mindset, setMindset] = useState<TacticalStyle>(session.style);
  const [playstyle, setPlaystyle] = useState(session.playstyle ?? PLAYSTYLES[session.style][0][0]);
  const [formation, setFormation] = useState(session.formation);
  const [speed, setSpeed] = useState<PlaybackSpeed>(DEFAULT_PLAYBACK_SPEED);
  const [playbackStart, setPlaybackStart] = useState(1);
  const [playing, setPlaying] = useState(false);
  const finishPlayback = useCallback(() => setPlaying(false), []);

  useEffect(() => {
    const controller = new AbortController();
    void gameApi.getPractice?.(session.sessionId, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(err => {
      if (!controller.signal.aborted) setFailure(userFacingError(err, 'Could not load the friendly.'));
    });
    return () => controller.abort();
  }, [session.sessionId, attempt]);

  async function act(action: PracticeRequest['action']) {
    if (!gameApi.practiceAction || !data || busy) return;
    setBusy(true);
    setFailure('');
    try {
      const patch = action === 'resume' ? { style:mindset, playstyle,
        formation:formation === session.formation ? undefined : formation } : {};
      const next = await gameApi.practiceAction(session.sessionId, { action, revision:data.draftRevision, ...patch });
      setPlaybackStart(action === 'kickoff' ? 0 : action === 'resume' ? 0.5 : 1);
      setPlaying(action !== 'reset');
      setData(next);
    } catch (err) {
      setFailure(userFacingError(err, 'The practice match could not continue.'));
    } finally {
      setBusy(false);
    }
  }

  return <AppDialog open onClose={onClose} dismissible={!busy} title="Tactics lab" titleId="tactics-lab-title" maxWidth="660px">
    <div className="room-inputs">
      {failure && <div role="alert"><p>{failure}</p>
        {!data && <button type="button" className="btn btn-sm" onClick={() => { setFailure(''); setAttempt(value => value + 1); }}>Retry</button>}
      </div>}
      {!data && !failure && <p role="status">Scouting opponent…</p>}
      {data?.phase === 'scouting' && <>
        <strong>Friendly vs {data.opponent.name} · {data.opponent.edition}</strong>
        <div className="scouting-odds" aria-label="Estimated 90-minute outcome">
          <span>Win <b>{percent(data.odds.win)}</b></span>
          <span>Draw <b>{percent(data.odds.draw)}</b></span>
          <span>Loss <b>{percent(data.odds.loss)}</b></span>
        </div>
        <ul className="room-roster" aria-label="Suggested tactics">
          {data.advice.map(plan => <li key={plan.formation + plan.playstyle}>
            <span>{plan.formation} · {PLAYSTYLES[plan.mindset].find(([id]) => id === plan.playstyle)?.[1]}</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => {
              setFormation(plan.formation);
              setMindset(plan.mindset);
              setPlaystyle(plan.playstyle);
            }} aria-pressed={formation === plan.formation && mindset === plan.mindset && playstyle === plan.playstyle}>
              Use at half-time
            </button>
          </li>)}
        </ul>
        <PlaybackSpeedSelect speed={speed} onChange={setSpeed} />
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act('kickoff')}>Play first half</button>
      </>}
      {data && data.phase !== 'scouting' && <>
        {data.phase === 'complete' && data.halftimePlaystyle && <p>
          Second half · {data.halftimeFormation ?? session.formation} · {Object.values(PLAYSTYLES).flat().find(([id]) => id === data.halftimePlaystyle)?.[1]}
        </p>}
        <div className="practice-playback-controls">
          <PlaybackSpeedSelect speed={speed} onChange={setSpeed} />
          {playing && <button type="button" className="btn btn-sm" onClick={() => setPlaybackStart(1)}>Skip playback</button>}
        </div>
        <MatchClock key={data.phase} match={data.match} initialProgress={playbackStart}
          playbackMs={PLAYBACK_SPEEDS[speed].durationMs / (data.phase === 'halftime' ? 2 : 1)}
          onPlaybackEnd={finishPlayback}
          finalLabel={data.phase === 'halftime' ? 'Half-time' : 'Full time'} />
        {data.phase === 'halftime' ? <>
          <div className="room-input-row">
            <label>Half-time formation<select value={formation} disabled={busy}
              onChange={event => setFormation(event.target.value as FormationId)}>
              {data.formations.map(shape => <option key={shape}>{shape}</option>)}
            </select></label>
            <label>Half-time mindset<select value={mindset} disabled={busy} onChange={event => {
              const style = event.target.value as TacticalStyle;
              setMindset(style);
              setPlaystyle(PLAYSTYLES[style][0][0]);
            }}>
              {Object.entries(MINDSET_LABELS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label>Half-time playstyle<select value={playstyle} disabled={busy} onChange={event => setPlaystyle(event.target.value)}>
              {PLAYSTYLES[mindset].map(([id,label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act('resume')}>Play second half</button>
        </> : <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void act('reset')}>Reset friendly</button>}
      </>}
    </div>
  </AppDialog>;
}
