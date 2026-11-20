import type { RegisterDeviceRequest } from '@web/modules/push/types';
import type { OsPermission } from '@web/shared/platform';

/**
 * D-189 — the client-side rules of phone notifications, as pure functions. The plugin, Android's
 * permission prompt and the HTTP call are I/O and live in `services/`; what to do about them is here, so
 * "does the app nag a person who said no" is a unit test and not something found on a phone.
 */

export interface PushFacts {
  readonly native: boolean;
  /** The person's own switch (Settings). On until they turn it off. */
  readonly wanted: boolean;
  /** What Android says now. */
  readonly permission: OsPermission;
  /** Whether Android's prompt has already been shown to this person by the app. */
  readonly asked: boolean;
}

/**
 * What the app does on launch / sign-in:
 * - `register`: permission is there and the person wants it — get the token and tell the server;
 * - `ask-then-register`: the person has not been asked yet — ask once, then register if they agree;
 * - `skip`: not the installed app, switched off, refused, or asked and dismissed. **Never asks twice
 *   by itself**: after a "no" only the Settings switch asks again.
 */
export type StartPlan = 'register' | 'ask-then-register' | 'skip';

export function startPlan(facts: PushFacts): StartPlan {
  if (!facts.native || !facts.wanted) return 'skip';
  if (facts.permission === 'granted') return 'register';
  if (facts.permission === 'prompt' && !facts.asked) return 'ask-then-register';
  return 'skip';
}

/**
 * What Settings shows:
 * - `unavailable`: a browser, a PWA — there is nothing to switch, the row is not drawn;
 * - `loading`: permission not read yet;
 * - `blocked`: Android refuses notifications for this app. The switch reads off and the row says
 *   where to change it — the app cannot re-ask once Android has been told no for good;
 * - `on`: wanted and allowed;
 * - `off`: switched off, or wanted but not yet allowed.
 */
export type SettingsView = 'unavailable' | 'loading' | 'blocked' | 'on' | 'off';

export function settingsView(facts: {
  readonly native: boolean;
  readonly ready: boolean;
  readonly wanted: boolean;
  readonly permission: OsPermission;
}): SettingsView {
  if (!facts.native) return 'unavailable';
  if (!facts.ready) return 'loading';
  if (facts.permission === 'denied') return 'blocked';
  return facts.wanted && facts.permission === 'granted' ? 'on' : 'off';
}

/** Stored preferences are strings; absent or unreadable means the default, which is on. */
export function parseWanted(stored: string | null): boolean {
  return stored !== 'false';
}

export function registrationRequest(token: string, appVersion: string | undefined): RegisterDeviceRequest {
  return appVersion === undefined || appVersion === ''
    ? { token, platform: 'android' }
    : { token, platform: 'android', appVersion };
}
