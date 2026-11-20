import { describe, expect, it } from 'vitest';
import { createUpdateStamps, fetchLatestApk } from './appUpdateService';

const valid = {
  version: '1.0.7',
  versionCode: 7,
  builtAt: '2026-11-20T10:00:00Z',
  sizeBytes: 1000,
  sha256: 'a'.repeat(64),
  certSha256: 'b'.repeat(64),
  file: 'ott-chat-1.0.7.apk',
};

describe('fetchLatestApk', () => {
  it('asks the site origin and parses the body, object or string', async () => {
    let asked = '';
    const info = await fetchLatestApk((url) => {
      asked = url;
      return Promise.resolve({ status: 200, data: JSON.stringify(valid) });
    });
    expect(asked).toBe('https://chat.phufamily.com/download/version.json');
    expect(info?.versionCode).toBe(7);
    expect((await fetchLatestApk(() => Promise.resolve({ status: 200, data: valid })))?.version).toBe(
      '1.0.7',
    );
  });

  it('is null, never a throw, for a bad status, a malformed body or a network error', async () => {
    expect(await fetchLatestApk(() => Promise.resolve({ status: 404, data: valid }))).toBeNull();
    expect(await fetchLatestApk(() => Promise.resolve({ status: 200, data: '<!doctype html>' }))).toBeNull();
    expect(
      await fetchLatestApk(() => Promise.resolve({ status: 200, data: { versionCode: 'x' } })),
    ).toBeNull();
    expect(await fetchLatestApk(() => Promise.reject(new Error('offline')))).toBeNull();
  });
});

describe('createUpdateStamps', () => {
  it('round-trips through a Storage', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    } as unknown as Storage;
    const stamps = createUpdateStamps(storage);
    expect(stamps.readDismissed()).toBeNull();
    stamps.writeDismissed(7);
    stamps.writeLastChecked(123);
    expect(stamps.readDismissed()).toBe(7);
    expect(stamps.readLastChecked()).toBe(123);
  });

  it('survives storage that throws, or none at all', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    const stamps = createUpdateStamps(broken);
    expect(stamps.readDismissed()).toBeNull();
    expect(() => stamps.writeDismissed(7)).not.toThrow();
    expect(createUpdateStamps(null).readLastChecked()).toBeNull();
  });
});
