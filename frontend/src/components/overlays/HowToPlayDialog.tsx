import React from 'react';
import { useGame } from '../../state/GameContext';
import { AppDialog } from './AppDialog';

export const HowToPlayDialog: React.FC = () => {
  const { howToPlayOpen, setHowToPlayOpen } = useGame();

  return (
    <AppDialog
      open={howToPlayOpen}
      onClose={() => setHowToPlayOpen(false)}
      title="How to Play FCa32"
      titleId="how-to-play-title"
      footer={
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setHowToPlayOpen(false)}
        >
          Got It
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.92rem' }}>
        <p style={{ color: 'var(--ink-secondary)' }}>
          Build an unbeatable 11-player squad drawn across historical{' '}
          <strong>UEFA Champions League (1955–2027)</strong> and{' '}
          <strong>FIFA World Cup (1930–2026)</strong> archives, link teammates with verified pitch
          chemistry, and chase an undefeated run.
        </p>

        <div style={{ display: 'grid', gap: '0.75rem' }}>
          <div className="panel-card" style={{ background: 'var(--bg-subtle)' }}>
            <h2 className="font-display" style={{ fontSize: '1.1rem', textTransform: 'uppercase' }}>
              01 · Roll a Club or Nation &amp; Edition
            </h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--ink-secondary)', marginTop: '0.25rem' }}>
              Choose your Formation, Tactical Style, and Difficulty before rolling. You get 3
              re-rolls per draft (swap Another Team or Another Cup Edition) if you want a better
              draw.
            </p>
          </div>

          <div className="panel-card" style={{ background: 'var(--bg-subtle)' }}>
            <h2 className="font-display" style={{ fontSize: '1.1rem', textTransform: 'uppercase' }}>
              02 · Draft 11 Unique Players &amp; Link Chemistry
            </h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--ink-secondary)', marginTop: '0.25rem' }}>
              Pick one player from each rolled squad and place them into an eligible tactical slot
              on the pitch. Players who shared time on the pitch can form{' '}
              <strong>Chemistry Beams</strong> (Gold for same edition, Teal for career teammates).
              The same real player cannot be drafted twice in a run.
            </p>
          </div>

          <div className="panel-card" style={{ background: 'var(--bg-subtle)' }}>
            <h2 className="font-display" style={{ fontSize: '1.1rem', textTransform: 'uppercase' }}>
              03 · Simulate the Tournament
            </h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--ink-secondary)', marginTop: '0.25rem' }}>
              Lock your XI to battle through <strong>UCL League Phase + Knockouts (15 wins via direct qualification)</strong> or{' '}
              <strong>World Cup Groups + Knockouts (8-0)</strong>. Step through match-by-match or
              run Automatic playback, then collect your Tournament Sticker.
            </p>
          </div>
        </div>
      </div>
    </AppDialog>
  );
};
