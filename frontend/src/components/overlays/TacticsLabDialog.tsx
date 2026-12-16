import { userFacingError } from '../../api/userFacingError';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { gameApi } from '../../api';
import { MINDSET_LABELS, PLAYSTYLES } from '../../config/tactics';
import { DEFAULT_PLAYBACK_SPEED, PLAYBACK_SPEEDS, type PlaybackSpeed } from '../../config/playback';
import type { HistoricalOutcomeCounts, PracticeRequest, PracticeResponse, PracticeTactics, TacticsAnalysis } from '../../types/api';
import type { DraftSession, FormationId, TacticalStyle } from '../../types/game';
import { MatchClock } from '../MatchPlayback';
import { PlaybackSpeedSelect } from '../PlaybackSpeedSelect';
import { TacticsBoard } from '../TacticsBoard';
import { AppDialog } from './AppDialog';

const percent = (value: number) => Math.round(value * 100) + '%';
const sources = {
  worldcup: ['FIFA tactical analysis', 'https://www.fifatrainingcentre.com/en/fwc2022/technical-and-tactical-analysis/technical-tactical-overview.php'],
  euro: ['UEFA EURO technical report', 'https://www.uefatechnicalreports.com/uefa-euro-2024'],
  copa: ['Copa América archive', 'https://copaamerica.com/en'],
  ucl: ['UEFA technical reports', 'https://www.uefa.com/uefachampionsleague/news/029d-1ebab9db818d-b34c67444955-1000--now-available-2024-25-club-competition-technical-reports/'],
  'premier-league': ['Premier League tactical trends', 'https://www.premierleague.com/en/news/4271974/the-tactical-trends-of-the-season-so-far'],
  'la-liga': ['La Liga tactical review', 'https://www.laliga.com/en-CA/news/the-five-breakout-teams-of-laliga-ea-sports-2024-25'],
  bundesliga: ['Bundesliga tactical analysis', 'https://www.bundesliga.com/de/bundesliga/news/fc-bayern-munchen-hohes-pressing-risiko-viele-gegentore-vincent-kompany-29270'],
  'serie-a': ['Serie A match analysis', 'https://images.legaseriea.it/raw/private/fl_attachment/prd/i8uutxfoipjnar6ob8ip.pdf#page=6'],
  'ligue-1': ['Ligue 1 pressing analysis', 'https://ligue1.com/en/articles/l1_article_3716-a-closer-look-at-pressing-in-ligue-1'],
};

function Outcomes({ title, win, draw, loss }: { title: string; win: number; draw: number; loss: number }) {
  return <section className="tactics-outcomes">
    <strong>{title}</strong>
    <div className="scouting-odds">
      <span>Win <b>{percent(win)}</b></span>
      <span>Draw <b>{percent(draw)}</b></span>
      <span>Loss <b>{percent(loss)}</b></span>
    </div>
  </section>;
}

function historicalRates(count: HistoricalOutcomeCounts) {
  return { win: count.wins / count.matches, draw: count.draws / count.matches, loss: count.losses / count.matches };
}

function draftTactics(session: DraftSession): PracticeTactics {
  return { formation: session.formation, style: session.style, playstyle: session.playstyle ?? PLAYSTYLES[session.style][0][0] };
}

function PracticeTacticsFields({ tactics, formations, disabled, onChange }: {
  tactics: PracticeTactics;
  formations: FormationId[];
  disabled: boolean;
  onChange: (tactics: PracticeTactics) => void;
}) {
  return <div className="room-input-row">
    <label>Formation<select value={tactics.formation} disabled={disabled}
      onChange={event => onChange({ ...tactics, formation: event.target.value as FormationId })}>
      {formations.map(shape => <option key={shape}>{shape}</option>)}
    </select></label>
    <label>Mindset<select value={tactics.style} disabled={disabled} onChange={event => {
      const style = event.target.value as TacticalStyle;
      onChange({ ...tactics, style, playstyle: PLAYSTYLES[style][0][0] });
    }}>
      {Object.entries(MINDSET_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>
    <label>Playstyle<select value={tactics.playstyle} disabled={disabled}
      onChange={event => onChange({ ...tactics, playstyle: event.target.value })}>
      {PLAYSTYLES[tactics.style].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>
  </div>;
}

export function TacticsLabDialog({ session, onClose }: { session: DraftSession; onClose: () => void }) {
  const [data, setData] = useState<PracticeResponse>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tactics, setTactics] = useState(() => draftTactics(session));
  const [speed, setSpeed] = useState<PlaybackSpeed>(DEFAULT_PLAYBACK_SPEED);
  const [graphicsOpen, setGraphicsOpen] = useState(false);
  const [playbackStart, setPlaybackStart] = useState(1);
  const [playing, setPlaying] = useState(false);
  const playbackRegion = useRef<HTMLDivElement>(null);
  const practiceAvailable = Boolean(gameApi.getPractice && gameApi.practiceAction && session.status === 'ready_to_simulate');
  const [analysis, setAnalysis] = useState<{ key: string; result?: TacticsAnalysis; error?: string }>();
  const analysisKey = `${tactics.formation}:${tactics.style}:${tactics.playstyle}`;
  const result = analysis?.key === analysisKey ? analysis.result : undefined;
  const analysisError = analysis?.key === analysisKey ? analysis.error : undefined;
  const source = session.season?.id as keyof typeof sources | undefined;
  const [sourceTitle, sourceLink] = sources[source ?? session.competition] ?? sources[session.competition];
  const finishPlayback = useCallback(() => setPlaying(false), []);

  useEffect(() => {
    if (!practiceAvailable) return;
    const controller = new AbortController();
    void gameApi.getPractice?.(session.sessionId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setData(result);
      if (result.phase === 'scouting') return;
      setTactics(previous => {
        const opening = result.openingTactics ?? previous;
        const playstyle = result.halftimePlaystyle ?? opening.playstyle;
        const style = result.halftimeMindset ?? (Object.keys(PLAYSTYLES) as TacticalStyle[])
          .find(mindset => PLAYSTYLES[mindset].some(([id]) => id === playstyle)) ?? opening.style;
        return { formation: result.halftimeFormation ?? opening.formation, style, playstyle };
      });
    }).catch(err => {
      if (!controller.signal.aborted) setFailure(userFacingError(err, 'Could not load the friendly.'));
    });
    return () => controller.abort();
  }, [session.sessionId, attempt, practiceAvailable]);

  useLayoutEffect(() => {
    if (!playing) return;
    playbackRegion.current?.focus({ preventScroll: true });
    playbackRegion.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [playing, data?.phase]);

  useEffect(() => {
    const controller = new AbortController();
    void gameApi.getTacticsAnalysis?.(session.sessionId, tactics, controller.signal).then(result => {
      if (!controller.signal.aborted) setAnalysis({ key: analysisKey, result });
    }).catch(error => {
      if (!controller.signal.aborted) setAnalysis({ key: analysisKey, error: userFacingError(error, 'Could not load tactic statistics.') });
    });
    return () => controller.abort();
  }, [session.sessionId, tactics, analysisKey]);

  async function act(action: PracticeRequest['action']) {
    if (!gameApi.practiceAction || !data || busy) return;
    setBusy(true);
    setFailure('');
    try {
      const patch = action === 'kickoff' || (action === 'resume' && session.editableTactics) ? tactics : {};
      const next = await gameApi.practiceAction(session.sessionId, { action, revision:data.draftRevision, ...patch });
      const start = next.phase === 'halftime' && action === 'kickoff' ? 0
        : next.phase === 'complete' && action === 'resume' ? 0.5 : 1;
      setPlaybackStart(start);
      setPlaying(start < 1);
      if (action === 'reset') setTactics(draftTactics(session));
      setData(next);
    } catch (err) {
      setFailure(userFacingError(err, 'The practice match could not continue.'));
    } finally {
      setBusy(false);
    }
  }

  return <AppDialog open onClose={onClose} dismissible={!busy} title="Tactics lab" titleId="tactics-lab-title" maxWidth="660px">
    <div className="room-inputs">
      <TacticsBoard {...tactics} />
      {result && <>
        <Outcomes title="Estimated outcome with these tactics · 90 minutes" {...result.odds} />
        {!!result.historical.profile?.matches && <Outcomes
          title={`Documented season playstyle · ${result.historical.profile.matches.toLocaleString()} team results`}
          {...historicalRates(result.historical.profile)} />}
        {!!result.historical.aggregate.matches && <Outcomes
          title={`Competition archive · ${result.historical.aggregate.matches.toLocaleString()} team results`}
          {...historicalRates(result.historical.aggregate)} />}
        <p className="tactics-source">Estimates use the simulation engine. Archive figures use recorded results. <a href={sourceLink} target="_blank" rel="noreferrer">{sourceTitle}</a></p>
      </>}
      {analysisError && <p role="status">{analysisError}</p>}
      {failure && <div role="alert"><p>{failure}</p>
        {!data && <button type="button" className="btn btn-sm" onClick={() => { setFailure(''); setAttempt(value => value + 1); }}>Retry</button>}
      </div>}
      {practiceAvailable && !data && !failure && <p role="status">Scouting opponent…</p>}
      {data && <section className="room-inputs practice-friendly" aria-labelledby="practice-friendly-title">
        <h2 id="practice-friendly-title" className="font-display practice-friendly-heading">Practice friendly</h2>
        <p className="practice-friendly-meta">
          <strong>Friendly vs {data.opponent.name} · {data.opponent.edition}</strong>
          <br />This friendly is separate from your campaign.
        </p>
        {data.phase === 'scouting' && <PracticeTacticsFields tactics={tactics} formations={data.formations}
          disabled={busy} onChange={setTactics} />}
        {data.phase === 'complete' && data.halftimePlaystyle && <p>
          Second half · {data.halftimeFormation ?? data.openingTactics?.formation ?? session.formation} · {Object.values(PLAYSTYLES).flat().find(([id]) => id === data.halftimePlaystyle)?.[1]}
        </p>}
        <div className="room-inputs practice-match" ref={playbackRegion} role="region" aria-label="Friendly match playback" tabIndex={-1}>
          <div className="practice-playback-controls">
            <PlaybackSpeedSelect speed={speed} onChange={setSpeed} />
            {playing && <button type="button" className="btn btn-sm" onClick={() => setPlaybackStart(1)}>Skip playback</button>}
          </div>
          {data.phase === 'scouting' ? <button type="button" className="btn btn-primary" disabled={busy}
            onClick={() => void act('kickoff')}>Play first half</button> : <MatchClock key={data.phase} match={data.match} initialProgress={playbackStart}
            playbackMs={PLAYBACK_SPEEDS[speed].durationMs / (data.phase === 'halftime' ? 2 : 1)}
            onPlaybackEnd={finishPlayback}
            hideRatings={session.difficulty === 'from_memory'}
            graphicsOpen={graphicsOpen} setGraphicsOpen={setGraphicsOpen}
            friendlyTactics={{ formation: data.halftimeFormation, playstyle: data.halftimePlaystyle, mindset: data.halftimeMindset }}
            finalLabel={data.phase === 'halftime' ? 'Half-time' : 'Full time'} />}
        </div>
        {data.phase === 'halftime' && <>
          {session.editableTactics && <fieldset className="practice-halftime">
            <legend>Half-time tactics</legend>
            <PracticeTacticsFields tactics={tactics} formations={data.formations} disabled={playing || busy} onChange={setTactics} />
          </fieldset>}
          <button type="button" className="btn btn-primary" disabled={playing || busy} onClick={() => void act('resume')}>Play second half</button>
        </>}
        {data.phase === 'complete' && <button type="button" className="btn btn-secondary"
          disabled={playing || busy} onClick={() => void act('reset')}>Reset friendly</button>}
      </section>}
    </div>
  </AppDialog>;
}
