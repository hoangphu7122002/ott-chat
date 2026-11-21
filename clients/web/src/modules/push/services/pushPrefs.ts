import { parseWanted } from '@web/modules/push/model/push';

/**
 * This device's push settings: the switch, whether Android's prompt was already shown, and the last
 * FCM token the server was told about (needed to retire it on sign-out and to notice a rotation).
 * Per install, not per user: the switch is about this phone. `localStorage`, which survives a
 * sign-out on purpose (a wipe of "which token was I" would leave the old user's token registered).
 * Storage can be missing or throw, and then the defaults apply.
 */
export interface PushPrefs {
  readWanted(): boolean;
  writeWanted(wanted: boolean): void;
  readAsked(): boolean;
  writeAsked(asked: boolean): void;
  readToken(): string | null;
  writeToken(token: string | null): void;
}

const WANTED_KEY = 'ott.push.wanted';
const ASKED_KEY = 'ott.push.asked';
const TOKEN_KEY = 'ott.push.token';

const browserStorage = (): Storage | null => {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
};

export function createPushPrefs(storage: Storage | null = browserStorage()): PushPrefs {
  const read = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key: string, value: string | null): void => {
    try {
      if (value === null) storage?.removeItem(key);
      else storage?.setItem(key, value);
    } catch {
      // unwritable storage: the default applies next time
    }
  };
  return {
    readWanted: () => parseWanted(read(WANTED_KEY)),
    writeWanted: (wanted) => write(WANTED_KEY, wanted ? 'true' : 'false'),
    readAsked: () => read(ASKED_KEY) === 'true',
    writeAsked: (asked) => write(ASKED_KEY, asked ? 'true' : null),
    readToken: () => read(TOKEN_KEY),
    writeToken: (token) => write(TOKEN_KEY, token),
  };
}
