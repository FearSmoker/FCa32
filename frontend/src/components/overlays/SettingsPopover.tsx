import React, { useEffect } from 'react';
import { Monitor, Moon, Sun, Video } from 'lucide-react';
import { LANGUAGES } from '../../config/brand';
import { useGame } from '../../state/GameContext';
import type { useTheme } from '../../state/useTheme';

interface SettingsPopoverProps {
  popoverId: string;
  theme: ReturnType<typeof useTheme>;
}

export const SettingsPopover: React.FC<SettingsPopoverProps> = ({ popoverId, theme }) => {
  const { language, setLanguage, streamerMode, setStreamerMode, t } = useGame();
  const { preference, setTheme } = theme;

  useEffect(() => {
    if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
      import('@oddbird/popover-polyfill').catch(() => {
        // Optional polyfill fallback if not installed
      });
    }
  }, []);

  return (
    <div
      id={popoverId}
      className="settings-popover"
      {...({ popover: 'auto' } as Record<string, string>)}
      role="region"
      aria-label={t('settings.title')}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBlockEnd: '1px solid var(--border-subtle)',
          paddingBlockEnd: '0.55rem',
          marginBlockEnd: '0.85rem',
        }}
      >
        <h2
          className="font-display"
          style={{ fontSize: '1.15rem', fontWeight: 800, textTransform: 'uppercase' }}
        >
          {t('settings.title')}
        </h2>
      </div>

      {/* Theme */}
      <div style={{ marginBlockEnd: '0.95rem' }}>
        <p className="section-kicker" style={{ marginBlockEnd: '0.45rem' }}>
          {t('settings.theme')}
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.4rem' }}>
          <button
            type="button"
            className="option-chip"
            aria-pressed={preference === 'system'}
            onClick={() => setTheme('system')}
          >
            <Monitor size={14} aria-hidden="true" />
            <span>System</span>
          </button>
          <button
            type="button"
            className="option-chip"
            aria-pressed={preference === 'light'}
            onClick={() => setTheme('light')}
          >
            <Sun size={14} aria-hidden="true" />
            <span>Light</span>
          </button>
          <button
            type="button"
            className="option-chip"
            aria-pressed={preference === 'dark'}
            onClick={() => setTheme('dark')}
          >
            <Moon size={14} aria-hidden="true" />
            <span>Dark</span>
          </button>
        </div>
      </div>

      {/* Language */}
      <div style={{ marginBlockEnd: '0.95rem' }}>
        <p className="section-kicker" style={{ marginBlockEnd: '0.45rem' }}>
          {t('settings.language')}
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.35rem' }}>
          {LANGUAGES.map((lang) => (
            <button
              key={lang.code}
              type="button"
              className="option-chip"
              aria-pressed={language === lang.code}
              aria-label={lang.nativeName}
              onClick={() => setLanguage(lang.code)}
            >
              {lang.label}
            </button>
          ))}
        </div>
      </div>

      {/* Streamer Mode */}
      <div>
        <p className="section-kicker" style={{ marginBlockEnd: '0.45rem' }}>
          {t('settings.streamerMode')}
        </p>
        <div style={{ display: 'flex', gap: '0.4rem', marginBlockEnd: '0.35rem' }}>
          <button
            type="button"
            className="option-chip"
            style={{ flex: 1 }}
            aria-pressed={streamerMode}
            onClick={() => setStreamerMode(true)}
          >
            <Video size={14} aria-hidden="true" />
            <span>On</span>
          </button>
          <button
            type="button"
            className="option-chip"
            style={{ flex: 1 }}
            aria-pressed={!streamerMode}
            onClick={() => setStreamerMode(false)}
          >
            <span>Off</span>
          </button>
        </div>
        <p style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>
          {t('settings.streamerHint')}
        </p>
      </div>
    </div>
  );
};
