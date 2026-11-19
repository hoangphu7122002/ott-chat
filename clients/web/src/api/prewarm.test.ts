import { describe, expect, it, vi } from 'vitest';
import {
  PREWARM_INTERVAL_MS,
  PREWARM_KEY,
  isPrewarmDue,
  prewarmBackend,
  prewarmUrl,
  resetPrewarmForTest,
  startPrewarm,
} from './prewarm';
import type { PrewarmStorage } from './prewarm';
import type { FeatureFlags } from '@web/configs/feature-flags.config';

const REAL: FeatureFlags = {
  USE_MOCK_IDENTITY: false,
  USE_MOCK_CHAT: false,
  USE_MOCK_ANALYTICS: false,
  USE_MOCK_AI: false,
};

function memoryStorage(initial: Record<string, string> = {}): PrewarmStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

const okFetch = () => vi.fn(() => Promise.resolve(new Response(null, { status: 401 })));

describe('isPrewarmDue', () => {
  it('is due with no record, and not again within 4 minutes', () => {
    const storage = memoryStorage();
    expect(isPrewarmDue(storage, 1_000_000)).toBe(true);
    storage.setItem(PREWARM_KEY, '1000000');
    expect(isPrewarmDue(storage, 1_000_000 + PREWARM_INTERVAL_MS - 1)).toBe(false);
    expect(isPrewarmDue(storage, 1_000_000 + PREWARM_INTERVAL_MS)).toBe(true);
  });

  it('treats garbage and a record from the future as due', () => {
    expect(isPrewarmDue(memoryStorage({ [PREWARM_KEY]: 'nope' }), 5_000)).toBe(true);
    expect(isPrewarmDue(memoryStorage({ [PREWARM_KEY]: '9000' }), 5_000)).toBe(true);
  });

  it('is due when storage is missing or throws', () => {
    expect(isPrewarmDue(null, 1)).toBe(true);
    const throwing: PrewarmStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => undefined,
    };
    expect(isPrewarmDue(throwing, 1)).toBe(true);
  });
});

describe('prewarmUrl', () => {
  it('joins without doubling slashes, for relative and absolute bases', () => {
    expect(prewarmUrl('/api/v1', '/me')).toBe('/api/v1/me');
    expect(prewarmUrl('https://x.test/api/v1/', '/analytics/me')).toBe('https://x.test/api/v1/analytics/me');
  });
});

describe('prewarmBackend', () => {
  it('fires one anonymous, uncached GET per service, then is throttled', () => {
    const storage = memoryStorage();
    const fetchFn = okFetch();
    const deps = { apiBaseUrl: '/api/v1', flags: REAL, storage, fetchFn };

    const first = prewarmBackend({ ...deps, now: 10_000_000 });
    expect(first).toEqual(['/api/v1/me', '/api/v1/sync', '/api/v1/analytics/me', '/api/v1/ai/status']);
    expect(fetchFn).toHaveBeenCalledTimes(4);
    for (const [, init] of fetchFn.mock.calls as unknown as [string, RequestInit][]) {
      expect(init).toMatchObject({ method: 'GET', cache: 'no-store', keepalive: false, credentials: 'omit' });
      expect(init.headers).toBeUndefined();
    }

    expect(prewarmBackend({ ...deps, now: 10_000_000 + 60_000 })).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(4);

    expect(prewarmBackend({ ...deps, now: 10_000_000 + PREWARM_INTERVAL_MS })).toHaveLength(4);
    expect(fetchFn).toHaveBeenCalledTimes(8);
  });

  it('skips a mocked service and fires nothing when all are mocked', () => {
    const fetchFn = okFetch();
    const base = { apiBaseUrl: '/api/v1', storage: memoryStorage(), fetchFn, now: 1 };

    const some = prewarmBackend({ ...base, flags: { ...REAL, USE_MOCK_CHAT: true, USE_MOCK_AI: true } });
    expect(some).toEqual(['/api/v1/me', '/api/v1/analytics/me']);

    const none = prewarmBackend({
      ...base,
      storage: memoryStorage(),
      flags: {
        USE_MOCK_IDENTITY: true,
        USE_MOCK_CHAT: true,
        USE_MOCK_ANALYTICS: true,
        USE_MOCK_AI: true,
      },
    });
    expect(none).toEqual([]);
  });

  it('swallows a rejected or throwing fetch', async () => {
    const rejecting = vi.fn(() => Promise.reject(new Error('offline')));
    expect(() =>
      prewarmBackend({ apiBaseUrl: '/api/v1', flags: REAL, storage: null, now: 1, fetchFn: rejecting }),
    ).not.toThrow();
    await Promise.resolve();

    const throwing = vi.fn(() => {
      throw new TypeError('bad url');
    });
    expect(() =>
      prewarmBackend({ apiBaseUrl: '/api/v1', flags: REAL, storage: null, now: 1, fetchFn: throwing }),
    ).not.toThrow();
  });
});

describe('startPrewarm', () => {
  it('does nothing when disabled (dev, test), and runs once per page load when enabled', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status: 401 })));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      resetPrewarmForTest();
      const deps = { apiBaseUrl: '/api/v1', flags: REAL, storage: memoryStorage() };

      startPrewarm({ ...deps, enabled: false });
      vi.runAllTimers();
      expect(fetchSpy).not.toHaveBeenCalled();

      startPrewarm({ ...deps, enabled: true });
      startPrewarm({ ...deps, storage: memoryStorage(), enabled: true });
      expect(fetchSpy).not.toHaveBeenCalled(); // deferred, not run during startup
      vi.runAllTimers();
      expect(fetchSpy).toHaveBeenCalledTimes(4);
    } finally {
      resetPrewarmForTest();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
