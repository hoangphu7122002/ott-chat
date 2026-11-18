/**
 * The two display preferences a person can set — colour theme and density — as
 * pure functions, shared by clients/web and clients/admin. No React, no
 * globals: storage and the document root are parameters, so a unit test needs
 * neither a browser nor a fake `window`.
 *
 * ## What is stored, and what is not
 *
 * `system` is stored as *nothing at all* (the key is removed), and applied as
 * *no `data-theme` attribute*: the stylesheet's `@media (prefers-color-scheme)`
 * block then decides, which is the only way "follow the OS" stays live while the
 * page is open. `light` and `dark` are stored and applied as the attribute, which
 * outranks the media query. The same shape for density: `comfy` is the absence.
 *
 * ## Why every storage call is wrapped
 *
 * `localStorage` throws in a private window, with site data blocked, and in some
 * embedded webviews. A preference is a convenience: if it cannot be read the
 * page renders in the default, and if it cannot be written the choice lasts for
 * this visit. Neither may break the page.
 *
 * The inline script in each `index.html` repeats the *read* half of this in plain
 * ES5 (it must run before any module loads, to avoid a flash of the wrong
 * theme); `clients/theme/theme-init.js` is its source and a test keeps the three
 * copies identical.
 */

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type Density = 'comfy' | 'compact';

export const THEME_STORAGE_KEY = 'ott.theme';
export const DENSITY_STORAGE_KEY = 'ott.density';

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];
export const DENSITIES: readonly Density[] = ['comfy', 'compact'];

/** The slice of `Storage` this needs. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The slice of `HTMLElement` this needs — `document.documentElement`. */
export interface RootLike {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Anything that is not exactly `light` or `dark` means "follow the system". */
export function parseTheme(raw: string | null | undefined): ThemePreference {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

/** Anything that is not exactly `compact` means the default. */
export function parseDensity(raw: string | null | undefined): Density {
  return raw === 'compact' ? 'compact' : 'comfy';
}

/** What is actually painted, given the preference and what the OS asks for. */
export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

function read(storage: StorageLike | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage: StorageLike | undefined, key: string, value: string | null): void {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    // Blocked storage: the choice lasts for this visit, which is all it can.
  }
}

export function readTheme(storage: StorageLike | undefined): ThemePreference {
  return parseTheme(read(storage, THEME_STORAGE_KEY));
}

export function writeTheme(storage: StorageLike | undefined, preference: ThemePreference): void {
  write(storage, THEME_STORAGE_KEY, preference === 'system' ? null : preference);
}

export function readDensity(storage: StorageLike | undefined): Density {
  return parseDensity(read(storage, DENSITY_STORAGE_KEY));
}

export function writeDensity(storage: StorageLike | undefined, density: Density): void {
  write(storage, DENSITY_STORAGE_KEY, density === 'comfy' ? null : density);
}

export function applyTheme(root: RootLike, preference: ThemePreference): void {
  if (preference === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', preference);
}

export function applyDensity(root: RootLike, density: Density): void {
  if (density === 'comfy') root.removeAttribute('data-density');
  else root.setAttribute('data-density', density);
}
