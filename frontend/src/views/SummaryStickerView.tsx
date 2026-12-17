import React, { useState } from 'react';
import { Calendar, Check, Share2 } from 'lucide-react';
import { COMPETITIONS_META, getCupChallenge } from '../config/brand';
import { formatMatchRecord } from '../config/matchResult';
import { useGame } from '../state/GameContext';
import { TeamBadge } from '../components/icons/TeamBadge';
import { downloadSticker, ShareStickerModal } from '../components/overlays/ShareStickerModal';
import { AppDialog } from '../components/overlays/AppDialog';
import { StickerCampaignPanels } from '../components/CampaignSheet';
import type { AlbumCatalogId } from '../types/game';

export const SummaryStickerView: React.FC = () => {
  const {
    sticker,
    session,
    simulation,
    nextLeagueSeason,
    playLeagueAgain,
    busyAction,
    bootstrap,
    startNewGame,
    setInspectedCard,
    setDisputeTargetCard,
    setFriendsLobbyMode,
    setFreeModeOpen,
    setView,
    t,
  } = useGame();

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [copiedResult, setCopiedResult] = useState(false);
  const [resultToCopy, setResultToCopy] = useState('');

  if (!sticker) {
    return (
      <div className="surface-card panel-card" style={{ textAlign: 'center', padding: '3rem' }}>
        <p style={{ color: 'var(--ink-secondary)', marginBottom: '1rem' }}>
          Complete a simulation to generate your collectible tournament sticker.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setView('home')}>
          Return to Hub
        </button>
      </div>
    );
  }

  const compMeta = COMPETITIONS_META[sticker.competition];
  const campaignName = sticker.leagueName ?? simulation?.season?.name ?? compMeta.shortName;
  const isLeague = Boolean(sticker.leagueName || simulation?.season || session?.season);
  const rank = sticker.finalLeaguePosition;
  const challenge = getCupChallenge(sticker);
  const earnedDate = new Date(sticker.createdAt);
  const successTitle = sticker.isChampion && sticker.competition === 'worldcup' && !isLeague ? 'World champions'
    : !isLeague && sticker.finishLabel && !sticker.isChampion ? 'Tournament complete' : sticker.outcomeHeadline;
  const seedLabel = sticker.seedNumber && sticker.seedNumber > 0 ? `Seed #${sticker.seedNumber}` : '';

  const copyResult = async () => {
    const rating = sticker.overallRating == null ? '' : ` (OVR ${sticker.overallRating})`;
    const result = `FCa32 · ${campaignName}${rank ? ` · Finished #${rank}` : ''} · ${sticker.wins}-${sticker.draws}-${sticker.losses}${rating}${seedLabel ? ` · ${seedLabel}` : ''}`;
    try {
      await navigator.clipboard.writeText(result);
      setCopiedResult(true);
      window.setTimeout(() => setCopiedResult(false), 1800);
    } catch {
      setResultToCopy(result);
    }
  };

  return (
    <div className="matchday-sticker">
      <header className="sticker-page-heading"><h1 className="font-display">Your sticker</h1>
        <p>Saved to your album</p></header>
      <article className="sticker-frame" data-comp={isLeague ? 'leagues' : sticker.competition}>
        <header className="sticker-masthead">
          <div className="sticker-brand">
            <span className="brand-mark">FCa32</span>
          </div>
          <div className="sticker-edition">
            <strong>{campaignName}{Number.isFinite(earnedDate.getTime()) && `, ${earnedDate.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`}</strong>
            {seedLabel && <span className="font-mono">{seedLabel}</span>}
          </div>
        </header>

        <div className="sticker-title-panel">
          <div>
            <h2 className="sticker-outcome font-display">{successTitle}</h2>
            <p className="sticker-readable-record">{formatMatchRecord(sticker.wins, sticker.draws, sticker.losses)}</p>
            {(rank || sticker.finishLabel) && <div className="sticker-rank sticker-finish">
              <span>{rank ? 'Final rank' : 'Final finish'}</span>
              <strong className="font-display">{rank ? `#${rank}` : sticker.finishLabel}</strong>
            </div>}
          </div>
          {challenge && <div className="sticker-round-seal" data-passed={challenge.passed}>
            <strong className="font-display">{challenge.target}</strong>
            <small>{challenge.passed ? 'Perfect run' : 'Challenge failed'}</small>
          </div>}
        </div>

        <div className="sticker-stats">
          {[
            { label: 'Goals For', value: sticker.goalsFor },
            { label: 'Against', value: sticker.goalsAgainst },
            { label: 'OVR', value: sticker.overallRating ?? '—' },
            { label: 'Points', value: sticker.points },
          ].map(({label, value}) => <div key={label}>
            <strong className="font-display tabular-nums">{value}</strong>
            <span className="section-kicker">{label}</span>
          </div>)}
        </div>

        <p className="sticker-golden-boot">Golden Boot{' '}
          <strong>{sticker.goldenBootLeader.playerName}, {sticker.goldenBootLeader.goals} goals.</strong>
          {sticker.goldenBootRunnersUp.length > 0 && <> Then {sticker.goldenBootRunnersUp.map(r => `${r.playerName} ${r.goals}`).join(', ')}.</>}
        </p>

        {/* 11-Card Lineup Stack */}
        <div className="matchday-sticker-lineup">
          {sticker.lineup.map((item) => {
            const shirt = item.card.shirt_numbers[0];
            return (
              <button
                key={item.card.card_id}
                type="button"
                className={`sticker-lineup-item ${item.isGoldenHighlight ? 'is-gold' : ''}`}
                data-team={item.card.team_code}
                onClick={() => setInspectedCard(item.card)}
              >
                <span className="sticker-shirt-number font-display tabular-nums">
                  {shirt ?? item.role}
                </span>
                <span className="sticker-player-name">{item.card.player_name}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <TeamBadge
                    teamCode={item.card.team_code}
                    countryCode={item.card.nationality_code}
                    competition={sticker.competition}
                    size={18}
                  />
                  <div className="sticker-lineup-team">
                    <div style={{ fontWeight: 800, fontSize: '0.75rem' }}>{isLeague ? item.card.team_name : item.card.team_code}</div>
                    <div className="font-mono" style={{ fontSize: '0.68rem', color: 'var(--ink-muted)' }}>
                      {item.card.edition}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
          {sticker.stickerNumber > 0 && <div className="sticker-card-index"><strong>Sticker</strong>
            {sticker.stickerNumber} of {sticker.totalStickersInAlbum}
          </div>}
        </div>
      </article>

      <aside className="sticker-side">
      {/* Post-Match Action Buttons */}
      <div className="sticker-actions">
        <button type="button" className="btn btn-primary" onClick={() => setShareModalOpen(true)}>Share sticker</button>
        <button type="button" className="btn" onClick={() => downloadSticker(sticker)}>Download image</button>
        {simulation?.revision !== undefined && <button type="button" className="btn" onClick={() => setView('simulation')}>Watch replays</button>}
        <button type="button" className="btn"
          disabled={busyAction}
          onClick={() => {
            if (session?.friendRoomCode && session.mode === 'free') setFreeModeOpen(true);
            else if (isLeague) playLeagueAgain();
            else if (session?.mode === 'free') setView('free');
            else void startNewGame({ competition: sticker.competition });
          }}
        >
          <span>Draft again</span>
        </button>

      </div>

      <StickerCampaignPanels catalog={(sticker.leagueId ?? sticker.competition) as AlbumCatalogId}
        champion={sticker.isChampion} stickerId={sticker.stickerId} sessionId={simulation?.revision === undefined ? undefined : simulation.sessionId} />
      <div className="sticker-secondary-actions">
        {simulation?.phase === 'completed' && simulation.revision !== undefined && <button type="button" className="btn btn-sm"
          onClick={() => setView('scores')}>Scores and tables</button>}
        <details>
          <summary>More sticker actions</summary>
          <div className="sticker-actions">
        <button type="button" className="btn btn-sm" onClick={() => void copyResult()}>
          {copiedResult ? <Check size={15} /> : <Share2 size={15} />}{copiedResult ? 'Result copied' : 'Copy result'}
        </button>
        {session?.season && <button type="button" className="btn btn-lg" disabled={busyAction}
          onClick={() => session.friendRoomCode ? setFriendsLobbyMode(session.mode === 'free' ? 'free' : 'standard') : void nextLeagueSeason()}>
          {session.friendRoomCode ? 'New league room' : session.historicalClub ? 'Continue with this club' : 'Continue with this XI'}
        </button>}

        <button
          type="button"
          className="btn btn-secondary btn-lg"
          disabled={!bootstrap?.dailyChallenges[sticker.competition]}
          onClick={() => {
            const dc = bootstrap?.dailyChallenges[sticker.competition];
            if (dc) {
              void startNewGame({
                competition: dc.competition,
                mode: 'daily',
                formation: dc.formation,
                style: dc.style,
                difficulty: dc.difficulty,
                seed: dc.seed,
                dailyChallengeId: dc.challengeId,
              });
            }
          }}
        >
          <Calendar size={17} aria-hidden="true" />
          <span>{t('sticker.todaysChallenge')}</span>
        </button>
      {/* Dispute Rating Trigger */}
      <div style={{ textAlign: 'center' }}>
        <button
          type="button"
          style={{
            background: 'transparent',
            border: 0,
            color: 'var(--ink-muted)',
            textDecoration: 'underline',
            fontSize: '0.84rem',
            fontWeight: 600,
          }}
          onClick={() => {
            if (sticker.lineup[0]?.card) {
              setDisputeTargetCard(sticker.lineup[0].card);
            }
          }}
        >
          {t('sticker.disputeLink')}
        </button>
      </div>

          </div>
        </details>
      </div>
      </aside>
      <ShareStickerModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        sticker={sticker}
      />
      <AppDialog open={!!resultToCopy} title="Copy tournament result" titleId="share-result-title"
        onClose={() => setResultToCopy('')}>
        <label className="room-inputs">Select and copy your result
          <textarea className="share-result-input" rows={3} readOnly autoFocus value={resultToCopy}
            onFocus={event => event.target.select()} />
        </label>
      </AppDialog>
    </div>
  );
};
