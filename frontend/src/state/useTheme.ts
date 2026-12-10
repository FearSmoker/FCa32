import { useCallback, useEffect, useState } from 'react';
import type { ThemePreference } from '../types/game';

const STORAGE_KEY = 'fca32.colorScheme';

function readStoredScheme(): ThemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return 'system';
}

function getSystemIsDark(): boolean {
  return typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => readStoredScheme());
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemIsDark());

  const applyToMeta = useCallback((pref: ThemePreference) => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) {
      meta.content = pref === 'system' ? 'light dark' : pref;
    }
  }, []);

  useEffect(() => {
    applyToMeta(preference);
  }, [preference, applyToMeta]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = (e: MediaQueryListEvent) => {
      // Never remove a user-pinned theme when system preference shifts
      setSystemDark(e.matches);
    };
    media.addEventListener('change', onMediaChange);

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setPreference(readStoredScheme());
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      media.removeEventListener('change', onMediaChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setTheme = useCallback(
    (next: ThemePreference) => {
      setPreference(next);
      try {
        if (next === 'system') {
          localStorage.removeItem(STORAGE_KEY);
        } else {
          localStorage.setItem(STORAGE_KEY, next);
        }
      } catch {
        // Ignore storage write errors
      }
      applyToMeta(next);
    },
    [applyToMeta]
  );

  const resolvedTheme: 'light' | 'dark' =
    preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;

  return { preference, setTheme, systemDark, resolvedTheme };
}
