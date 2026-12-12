import React, { useState } from 'react';
import { Award, Calendar, Check, Image, RotateCcw, Share2 } from 'lucide-react';
import { COMPETITIONS_META } from '../config/brand';
import { useGame } from '../state/GameContext';
import { TeamBadge } from '../components/icons/TeamBadge';
import { ShareStickerModal } from '../components/overlays/ShareStickerModal';
import { AppDialog } from '../components/overlays/AppDialog';
import { CupChallengeBadge } from '../components/CupChallengeBadge';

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.35rem' }}>
      <article className="sticker-frame" data-comp={isLeague ? 'leagues' : sticker.competition}>
        <header className="sticker-masthead">
          <div className="sticker-brand">
            <span className="brand-mark">FCa32</span>
            <span className="section-kicker">Matchday Sticker</span>
          </div>
          <div className="sticker-edition">
            <strong>{campaignName}</strong>
            {seedLabel && <span className="font-mono">{seedLabel}</span>}
          </div>
        </header>

        <div className="sticker-identity">
          {sticker.stickerNumber > 0 && <span className="sticker-number font-mono">
            Sticker {sticker.stickerNumber}/{sticker.totalStickersInAlbum}
          </span>}
          <div className="sticker-feature">
            <TeamBadge teamCode={sticker.featuredTeamCode} countryCode={sticker.featuredCountryCode}
              competition={sticker.competition} size={22} />
            <span>{isLeague ? sticker.featuredTeamName : sticker.featuredTeamCode} {sticker.featuredEdition}</span>
          </div>
        </div>

        <div className={rank || sticker.finishLabel ? 'sticker-outcome-row' : undefined}>
          <h1 className="sticker-outcome font-display">{sticker.finishLabel ? 'Tournament Complete' : sticker.outcomeHeadline}</h1>
          {rank && <div className="sticker-rank">
            <span>Final rank</span>
            <strong className="font-display tabular-nums">#{rank}</strong>
          </div>}
          {!rank && sticker.finishLabel && <div className="sticker-rank sticker-finish">
            <span>Final finish</span>
            <strong className="font-display">{sticker.finishLabel}</strong>
          </div>}
        </div>
        <div className="sticker-record-row">
          <div>
            <div className="sticker-record-big tabular-nums">{sticker.wins}–{sticker.draws}–{sticker.losses}</div>
            <div className="section-kicker sticker-record-label">W · D · L</div>
          </div>
          {!isLeague && <CupChallengeBadge sticker={sticker} />}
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

        {/* Golden Boot Callout */}
        <div
          style={{
            padding: '0.75rem',
            border: '1.5px dashed var(--wc-accent)',
            borderRadius: 'var(--radius-sm)',
            textAlign: 'center',
            marginBottom: '1rem',
          }}
        >
          <div
            className="section-kicker"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', color: 'var(--wc-accent)' }}
          >
            <Award size={13} aria-hidden="true" />
            <span>Golden Boot</span>
          </div>
          <div className="font-display" style={{ fontSize: '1.35rem', fontWeight: 800, textTransform: 'uppercase' }}>
            {sticker.goldenBootLeader.playerName}{' '}
            <span style={{ color: 'var(--wc-accent)' }}>{sticker.goldenBootLeader.goals}</span>
          </div>
          {sticker.goldenBootRunnersUp.length > 0 && (
            <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
              {sticker.goldenBootRunnersUp.map((r) => `${r.playerName} ${r.goals}`).join(' · ')}
            </div>
          )}
        </div>

        {/* 11-Card Lineup Stack */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          {sticker.lineup.map((item) => {
            const shirt = item.card.shirt_numbers[0];
            return (
              <button
                key={item.card.card_id}
                type="button"
                className={`sticker-lineup-item ${item.isGoldenHighlight ? 'is-gold' : ''}`}
                style={{ textAlign: 'start', width: '100%' }}
                onClick={() => setInspectedCard(item.card)}
              >
                <span className="font-mono tabular-nums" style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                  {shirt ?? item.role}
                </span>
                <span
                  className="sticker-player-name"
                  style={{color: item.isGoldenHighlight ? 'var(--wc-accent)' : 'var(--ink-primary)'}}
                >
                  {item.card.player_name}
                </span>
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
        </div>
      </article>

      {/* Post-Match Action Buttons */}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.65rem' }}>
        {simulation?.revision !== undefined && <button type="button" className="btn btn-secondary"
          onClick={() => setView('simulation')}>Tournament replays</button>}
        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={() => setShareModalOpen(true)}
        >
          <Image size={18} aria-hidden="true" />
          <span>{t('sticker.shareImage')}</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-lg"
          onClick={() => void copyResult()}
        >
          {copiedResult ? <Check size={18} /> : <Share2 size={18} />}
          <span>{copiedResult ? 'Result copied' : 'Copy result'}</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-lg"
          disabled={busyAction}
          onClick={() => {
            if (session?.friendRoomCode && session.mode === 'free') setFreeModeOpen(true);
            else if (isLeague) playLeagueAgain();
            else if (session?.mode === 'free') setView('free');
            else void startNewGame({ competition: sticker.competition });
          }}
        >
          <RotateCcw size={17} aria-hidden="true" />
          <span>{t('sticker.playAgain')}</span>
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
      </div>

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
