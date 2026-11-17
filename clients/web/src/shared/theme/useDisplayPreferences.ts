import { useCallback, useEffect, useState } from 'react';
import {
  applyDensity,
  applyTheme,
  readDensity,
  readTheme,
  resolveTheme,
  writeDensity,
  writeTheme,
} from '@uitheme/preference';
import type { Density, ResolvedTheme, ThemePreference } from '@uitheme/preference';
import { applyStatusBarForTheme } from '@web/shared/platform';

/** `localStorage`, or `undefined` where even touching it throws (blocked site data). */
function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function systemPrefersDark(): boolean {
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export interface DisplayPreferences {
  readonly theme: ThemePreference;
  /** What is painted: `theme`, with `system` resolved against the OS. */
  readonly resolved: ResolvedTheme;
  readonly density: Density;
  setTheme(next: ThemePreference): void;
  setDensity(next: Density): void;
}

/**
 * Theme and density, persisted and applied to `<html>` (the rule and the storage
 * shape are `@uitheme/preference`'s). The attribute is already set before first
 * paint by the inline script in `index.html`; this hook only changes it on
 * demand and keeps `resolved` honest while the OS flips under a `system` choice.
 *
 * Inside the Capacitor shell the status-bar glyphs follow `resolved`, so the
 * Android app is not left with dark glyphs on a dark page.
 */
export function useDisplayPreferences(): DisplayPreferences {
  const [theme, setThemeState] = useState<ThemePreference>(() => readTheme(storage()));
  const [density, setDensityState] = useState<Density>(() => readDensity(storage()));
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);

  useEffect(() => {
    const query = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    if (query === undefined) return undefined;
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved = resolveTheme(theme, systemDark);

  useEffect(() => {
    void applyStatusBarForTheme(resolved);
  }, [resolved]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    writeTheme(storage(), next);
    applyTheme(document.documentElement, next);
  }, []);

  const setDensity = useCallback((next: Density) => {
    setDensityState(next);
    writeDensity(storage(), next);
    applyDensity(document.documentElement, next);
  }, []);

  return { theme, resolved, density, setTheme, setDensity };
}
