// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it } from 'vitest';
import { createPushPrefs } from '@web/modules/push/services/pushPrefs';

const memory = (): Storage => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  } as unknown as Storage;
};

describe('createPushPrefs (D-189)', () => {
  it('defaults to on, not asked, no token', () => {
    const prefs = createPushPrefs(memory());
    expect(prefs.readWanted()).toBe(true);
    expect(prefs.readAsked()).toBe(false);
    expect(prefs.readToken()).toBeNull();
  });

  it('remembers the switch, the asked flag and the token, and forgets the token on null', () => {
    const prefs = createPushPrefs(memory());
    prefs.writeWanted(false);
    prefs.writeAsked(true);
    prefs.writeToken('t');
    expect([prefs.readWanted(), prefs.readAsked(), prefs.readToken()]).toEqual([false, true, 't']);

    prefs.writeToken(null);
    expect(prefs.readToken()).toBeNull();
  });

  it('survives storage that is missing or throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    for (const storage of [null, throwing]) {
      const prefs = createPushPrefs(storage);
      expect(() => prefs.writeWanted(false)).not.toThrow();
      expect(prefs.readWanted()).toBe(true);
    }
  });
});
