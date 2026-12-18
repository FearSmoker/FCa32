import React, { useState } from 'react';
import { Calendar, Check, Share2 } from 'lucide-react';
import { stickerPresentation } from '../config/stickerPresentation';
import { useGame } from '../state/GameContext';
import { downloadSticker, ShareStickerModal } from '../components/overlays/ShareStickerModal';
import { AppDialog } from '../components/overlays/AppDialog';
import { ChampionshipSticker } from '../components/ChampionshipSticker';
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
    selectCatalog,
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

  const presentation = stickerPresentation(sticker);
  const isLeague = presentation.isLeague || Boolean(simulation?.season || session?.season);
  const rank = sticker.finalLeaguePosition;
  const stickerCatalog = (sticker.leagueId ?? sticker.competition) as AlbumCatalogId;

  const copyResult = async () => {
    const rating = sticker.overallRating == null ? '' : ` (OVR ${sticker.overallRating})`;
    const result = `FCa32 · ${presentation.campaign}${rank ? ` · Finished #${rank}` : ''} · ${sticker.wins}-${sticker.draws}-${sticker.losses}${rating}${presentation.seed ? ` · ${presentation.seed}` : ''}`;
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
      <ChampionshipSticker sticker={sticker} onPlayerClick={setInspectedCard} />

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

      <StickerCampaignPanels catalog={stickerCatalog}
        champion={sticker.isChampion} stickerId={sticker.stickerId} sessionId={simulation?.revision === undefined ? undefined : simulation.sessionId}
        onOpenAlbum={() => { selectCatalog(stickerCatalog); setView('album'); }} />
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
          disabled={!bootstrap?.dailyChallenges[sticker.competition] ||
            Boolean(bootstrap.dailyChallenges[sticker.competition]?.completedSessionId ||
              (session?.dailyChallengeId && session.dailyChallengeId === bootstrap.dailyChallenges[sticker.competition]?.challengeId))}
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
