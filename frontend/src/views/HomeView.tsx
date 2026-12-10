import React, { useMemo } from 'react';
import { ArrowRight, Calendar, Dices, Flame, SlidersHorizontal, Sparkles, Trophy, Users } from 'lucide-react';
import { COMPETITIONS_META } from '../config/brand';
import { START_LABELS } from '../config/tactics';
import { useGame } from '../state/GameContext';
import type { DraftSlotAssignment } from '../types/game';
import { TeamBadge } from '../components/icons/TeamBadge';
import { TacticalPitch } from '../components/pitch/TacticalPitch';

const recapDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

export const HomeView: React.FC = () => {
  const {
    competition,
    setCompetition,
    competitionTab,
    setCompetitionTab,
    bootstrap,
    bootstrapLoading,
    startNewGame,
    setFriendsLobbyOpen,
    setInspectedCard,
    setView,
    session,
    t,
  } = useGame();

  const inLeague = competitionTab === 'leagues';
  const activeDaily = inLeague ? undefined : bootstrap?.dailyChallenges[competition];
  const showcase = bootstrap?.showcaseLineups[competitionTab];

  const showcaseSlots: DraftSlotAssignment[] = useMemo(() => {
    if (!showcase) return [];
    return showcase.cards.map((item, idx) => ({
      slotIndex: item.slotIndex,
      role: item.role,
      line: item.card.position,
      card: item.card,
      pickOrder: idx + 1,
    }));
  }, [showcase]);

  const activeMeta = COMPETITIONS_META[competition];

  return (
    <div className="home-stack">
      {/* Hero Stage */}
      <section className="hero-grid" aria-labelledby="hero-heading">
        <div>
          <span
            className="section-kicker"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.28rem 0.65rem',
              borderRadius: '999px',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>{inLeague ? 'Domestic League Archives' : 'UCL 1955–2027 & World Cup 1930–2026 Archives'}</span>
          </span>

          <h1 id="hero-heading" className="hero-headline">
            {t('hero.title.1')} <br />
            {t('hero.title.2')} <br />
            <span className="accent">{inLeague ? 'Play the season.' : t('hero.title.3')}</span>
          </h1>

          <p className="hero-lead">{inLeague
            ? 'Build an XI from historical club squads and take it through a full domestic league season.'
            : t('hero.subtitle')}</p>

          <div className="hero-cta-row">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => {
                if (inLeague) setView('league-setup');
                else void startNewGame({ competition });
              }}
            >
              <span>
                {t('hero.playNow')} · {inLeague ? 'Leagues' : activeMeta.shortName}
              </span>
              <Dices size={20} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={() => setFriendsLobbyOpen(true)}
            >
              <Users size={18} aria-hidden="true" />
              <span>{t('hero.withFriends')}</span>
            </button>

            <button
              type="button"
              className="btn btn-lg"
              onClick={() => setView('free')}
            >
              <SlidersHorizontal size={17} aria-hidden="true" />
              <span>{t('hero.freeMode')}</span>
            </button>
          </div>

          <div className="hero-telemetry-line">
            <span>
              <strong className="tabular-nums" style={{ color: 'var(--ink-primary)' }}>
                {bootstrap ? bootstrap.squadsBuiltToday.toLocaleString() : '—'}
              </strong>{' '}
              {t('hero.squadsToday')}
            </span>
            {session && (!inLeague || session.season) && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setView(session.status === 'completed' ? 'sticker'
                  : session.status === 'simulating' ? 'simulation' : 'draft')}
              >
                {session.status === 'completed' ? session.season ? 'View Season Results' : 'View Tournament Results'
                  : session.status === 'simulating' ? session.season ? 'Resume Live Season' : 'Resume Live Tournament'
                    : `Resume Active XI (${session.telemetry.filledCount}/11)`} →
              </button>
            )}
          </div>
        </div>

        {/* Interactive Legend Showcase Pitch */}
        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '0.5rem',
              paddingInline: '0.25rem',
            }}
          >
            <span className="section-kicker">
              {showcase?.teamLabel ?? 'Loading historical XI…'}
            </span>
            <span style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>
              Select a player to view their card
            </span>
          </div>
          {showcase ? (
            <TacticalPitch
              competition={competition}
              formation={showcase.formation}
              slots={showcaseSlots}
              compact
              pitchLabel={showcase.teamLabel}
              onSlotClick={(_, card) => {
                if (card) setInspectedCard(card);
              }}
            />
          ) : (
            <div
              className="surface-card"
              style={{
                maxInlineSize: '430px',
                aspectRatio: '3 / 4.05',
                marginInline: 'auto',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <span style={{ color: 'var(--ink-muted)' }}>
                {bootstrapLoading ? 'Loading archive showcase…' : 'Showcase unavailable'}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Daily Challenge Banner */}
      {activeDaily && (
        <section className="surface-card daily-hero-card" aria-labelledby="daily-challenge-heading">
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
              <span className="section-kicker">
                Daily Challenge · {activeMeta.shortName}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  color: 'var(--cta-primary)',
                }}
              >
                <Flame size={14} aria-hidden="true" />
                <span>Bonus Mission: {activeDaily.bonusMission}</span>
              </span>
            </div>

            <h2
              id="daily-challenge-heading"
              className="font-display"
              style={{ fontSize: '2.1rem', fontWeight: 800, marginTop: '0.35rem', lineHeight: 1 }}
            >
              {activeDaily.title}
            </h2>

            <p style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)', marginTop: '0.45rem' }}>
              <strong className="tabular-nums">{activeDaily.playedCount.toLocaleString()}</strong>{' '}
              played · {activeDaily.subtitle} Closes at {activeDaily.closesAtUtc}.
            </p>

            <div className="daily-switch-list">
              {(['worldcup', 'ucl'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={competition === code}
                  style={
                    competition === code
                      ? { borderColor: 'var(--ink-primary)', background: 'var(--bg-subtle)' }
                      : undefined
                  }
                  onClick={() => setCompetition(code)}
                >
                  <span
                    style={{
                      inlineSize: '8px',
                      blockSize: '8px',
                      borderRadius: '999px',
                      background:
                        code === 'ucl' ? 'var(--ucl-accent)' : 'var(--wc-accent)',
                    }}
                    aria-hidden="true"
                  />
                  <span>{COMPETITIONS_META[code].shortName} · Today&apos;s Challenge</span>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', alignItems: 'stretch' }}>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() =>
                void startNewGame({
                  competition: activeDaily.competition,
                  mode: 'daily',
                  formation: activeDaily.formation,
                  style: activeDaily.style,
                  difficulty: activeDaily.difficulty,
                  seed: activeDaily.seed,
                  dailyChallengeId: activeDaily.challengeId,
                })
              }
            >
              <Calendar size={18} aria-hidden="true" />
              <span>Play The Challenge</span>
              <ArrowRight size={18} aria-hidden="true" />
            </button>
            <div style={{ textAlign: 'center', fontSize: '0.75rem', color: 'var(--ink-muted)' }}>
              {activeDaily.formation}
            </div>
          </div>
        </section>
      )}

      {!inLeague && !!bootstrap?.leagues?.length && (
        <section className="surface-card panel-card league-hub-link" aria-labelledby="league-hub-heading">
          <div>
            <h2 id="league-hub-heading" className="font-display">League season</h2>
            <p>Choose a domestic league and play a full season.</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => {
            setCompetitionTab('leagues');
            setView('league-setup');
          }}>
            Choose a league <ArrowRight size={16} aria-hidden="true" />
          </button>
        </section>
      )}

      {!!bootstrap?.recentCups?.length && (
        <section className="surface-card panel-card recent-cups" aria-labelledby="recent-cups-heading">
          <h2 id="recent-cups-heading" className="font-display">
            <Trophy size={20} aria-hidden="true" /> Recent cups
          </h2>
          <ul className="recent-cups-grid">
            {bootstrap.recentCups.map(cup => (
              <li key={cup.id} className="recent-cup">
                <div className="recent-cup-heading">
                  <div>
                    <strong>{COMPETITIONS_META[cup.competition].name}</strong>
                    <span>{cup.start === 'full' ? 'Full tournament' : START_LABELS[cup.start]}</span>
                  </div>
                  <time dateTime={cup.completedAt}>{recapDate.format(new Date(cup.completedAt))}</time>
                </div>
                <dl className="recent-cup-stats">
                  <div><dt>Managers</dt><dd>{cup.managers}</dd></div>
                  <div><dt>Matches</dt><dd>{cup.matches}</dd></div>
                  <div><dt>Goals</dt><dd>{cup.goals}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Dual Competition Cards (UCL & World Cup) */}
      <section aria-labelledby="competitions-heading">
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            marginBottom: '0.9rem',
          }}
        >
          <div>
            <h2
              id="competitions-heading"
              className="font-display"
              style={{ fontSize: '1.75rem', fontWeight: 800, textTransform: 'uppercase' }}
            >
              Choose a competition
            </h2>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setView('album')}>
            <Trophy size={14} aria-hidden="true" />
            <span>Sticker Album</span>
          </button>
        </div>

        <div className="comp-cards-grid">
          {bootstrap?.competitions.map((comp) => (
            <article key={comp.competition} className="surface-card comp-hub-card">
              <div className="comp-hub-banner" data-comp={comp.competition}>
                <div>
                  <div className="section-kicker" style={{ color: 'rgba(255,255,255,0.78)' }}>
                    {comp.yearRange[0]}–{comp.yearRange[1]} · {comp.editionsCount} Editions
                  </div>
                  <h3
                    className="font-display"
                    style={{ fontSize: '1.55rem', fontWeight: 800, textTransform: 'uppercase' }}
                  >
                    {comp.name}
                  </h3>
                </div>
                <div style={{ textAlign: 'end' }}>
                  <div className="font-display" style={{ fontSize: '2.2rem', fontWeight: 800, lineHeight: 0.9 }}>
                    {comp.perfectScoreTarget}–0
                  </div>
                  <div style={{ fontSize: '0.68rem', letterSpacing: '0.1em', opacity: 0.85 }}>
                    PERFECT RUN
                  </div>
                </div>
              </div>

              <div className="comp-hub-body">
                <p style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)' }}>{comp.tagline}</p>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    {comp.iconicCodes.map((code) => (
                      <TeamBadge
                        key={code}
                        teamCode={code}
                        countryCode={code}
                        competition={comp.competition}
                        size={26}
                      />
                    ))}
                  </div>
                  <span className="font-mono" style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                    {comp.albumCollected}/{comp.albumTotal} stickers
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: '0.5rem',
                    padding: '0.6rem',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-subtle)',
                    fontSize: '0.76rem',
                    textAlign: 'center',
                  }}
                >
                  <div>
                    <div className="font-mono tabular-nums" style={{ fontWeight: 800 }}>
                      {comp.teamsCount.toLocaleString()}
                    </div>
                    <div style={{ color: 'var(--ink-muted)' }}>
                      {comp.competition === 'ucl' ? 'Clubs' : 'Nations'}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono tabular-nums" style={{ fontWeight: 800 }}>
                      {comp.squadsCount.toLocaleString()}
                    </div>
                    <div style={{ color: 'var(--ink-muted)' }}>Squads</div>
                  </div>
                  <div>
                    <div className="font-mono tabular-nums" style={{ fontWeight: 800 }}>
                      {comp.playersCount.toLocaleString()}
                    </div>
                    <div style={{ color: 'var(--ink-muted)' }}>Players</div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', marginTop: 'auto' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => void startNewGame({ competition: comp.competition })}
                  >
                    Play {comp.shortName}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const dc = bootstrap.dailyChallenges[comp.competition];
                      void startNewGame({
                        competition: comp.competition,
                        mode: 'daily',
                        formation: dc.formation,
                        style: dc.style,
                        difficulty: dc.difficulty,
                        seed: dc.seed,
                        dailyChallengeId: dc.challengeId,
                      });
                    }}
                  >
                    Daily →
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 01 Roll · 02 Build · 03 Simulate Strip */}
      <section aria-label="Game loop steps">
        <div className="steps-grid">
          {[
            { num: '01', title: t('steps.01.title'), desc: t('steps.01.desc') },
            { num: '02', title: t('steps.02.title'), desc: t('steps.02.desc') },
            { num: '03', title: t('steps.03.title'), desc: t('steps.03.desc') },
          ].map((step) => (
            <div key={step.num} className="surface-card step-card">
              <span className="step-num">{step.num}</span>
              <div>
                <h3
                  className="font-display"
                  style={{ fontSize: '1.2rem', fontWeight: 800, textTransform: 'uppercase' }}
                >
                  {step.title}
                </h3>
                <p style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
