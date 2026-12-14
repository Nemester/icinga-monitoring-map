import { createContext, useContext, useEffect, useState } from 'react';
import { readStorage, storageKey, writeStorage } from '../lib/storage';

export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = storageKey('theme');

function read(): ThemeChoice {
  const v = readStorage(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

/** Follows the OS by default; the user can override (stored per browser). */
export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const [theme, setTheme] = useState<ThemeChoice>(read);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    writeStorage(KEY, theme === 'system' ? null : theme);
  }, [theme]);
  return [theme, setTheme];
}

/** Resolved light/dark, for React Flow's colorMode. */
export function useResolvedDark(theme: ThemeChoice): boolean {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = () => setSystemDark(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return theme === 'system' ? systemDark : theme === 'dark';
}

export const ThemeContext = createContext<ThemeChoice>('system');

/** Resolved dark/light of the app-wide theme choice. */
export function useIsDark(): boolean {
  return useResolvedDark(useContext(ThemeContext));
}
