import { describe, expect, it } from 'vitest';
import {
  RETENTION_DAYS,
  STALE_AFTER_HOURS,
  ageHours,
  isExpired,
  isStale,
  latestRun,
  manifestKey,
  parseManifestKey,
  parseStamp,
  runPrefix,
  stampOf,
  surviving,
  tableKey,
  tiersFor,
} from '@backup/naming';

const at = (iso: string): Date => new Date(iso);

describe('stamp and keys', () => {
  it('formats UTC, second resolution, sortable', () => {
    expect(stampOf(at('2026-11-18T19:00:05Z'))).toBe('20261118T190005Z');
    expect(stampOf(at('2026-01-02T03:04:05Z')) < stampOf(at('2026-01-02T03:04:06Z'))).toBe(true);
  });

  it('is not affected by the local timezone offset in the input', () => {
    // 02:00 in Ho Chi Minh is 19:00 UTC the day before.
    expect(stampOf(at('2026-11-19T02:00:00+07:00'))).toBe('20261118T190000Z');
  });

  it('parses a stamp back, and rejects anything else', () => {
    expect(parseStamp('20261118T190005Z')?.toISOString()).toBe('2026-11-18T19:00:05.000Z');
    expect(parseStamp('2026-11-18')).toBeUndefined();
    expect(parseStamp('20261318T190005Z')).toBeUndefined();
  });

  it('lays a run out as tier/target/stamp/', () => {
    const prefix = runPrefix('daily', 'chat', '20261118T190000Z');
    expect(prefix).toBe('daily/chat/20261118T190000Z/');
    expect(tableKey(prefix, 'chat', 'messages')).toBe('daily/chat/20261118T190000Z/chat.messages.copy.gz');
    expect(manifestKey(prefix)).toBe('daily/chat/20261118T190000Z/manifest.json');
  });

  it('round-trips a manifest key', () => {
    const key = manifestKey(runPrefix('weekly', 'supabase', '20261115T190000Z'));
    expect(parseManifestKey(key)).toMatchObject({
      tier: 'weekly',
      target: 'supabase',
      stamp: '20261115T190000Z',
    });
  });

  it('does not take a table object for a manifest', () => {
    expect(parseManifestKey('daily/chat/20261118T190000Z/chat.messages.copy.gz')).toBeUndefined();
    expect(parseManifestKey('monthly/chat/20261118T190000Z/manifest.json')).toBeUndefined();
  });
});

describe('tiers', () => {
  it('every run is a daily', () => {
    expect(tiersFor(at('2026-11-18T19:00:00Z'))).toEqual(['daily']); // Wednesday
  });

  it('the Sunday run (UTC) is also a weekly', () => {
    expect(tiersFor(at('2026-11-15T19:00:00Z'))).toEqual(['daily', 'weekly']); // Sunday
  });

  it('decides the day in UTC, not locally', () => {
    // Monday 02:00 in Ho Chi Minh is still Sunday 19:00 UTC.
    expect(tiersFor(at('2026-11-16T02:00:00+07:00'))).toEqual(['daily', 'weekly']);
  });
});

describe('retention', () => {
  it('keeps 14 daily and 8 weekly', () => {
    expect(RETENTION_DAYS).toEqual({ daily: 14, weekly: 56 });
  });

  it('expires a daily at 14 days, not before', () => {
    const run = at('2026-11-01T19:00:00Z');
    expect(isExpired('daily', run, at('2026-11-15T18:59:59Z'))).toBe(false);
    expect(isExpired('daily', run, at('2026-11-15T19:00:00Z'))).toBe(true);
  });

  it('keeps a weekly well past the daily window', () => {
    const run = at('2026-09-20T19:00:00Z');
    expect(isExpired('weekly', run, at('2026-11-14T19:00:00Z'))).toBe(false); // 55 d
    expect(isExpired('weekly', run, at('2026-11-15T19:00:00Z'))).toBe(true); // 56 d
  });

  it('over nine weeks leaves 14 dailies and 8 weeklies', () => {
    const now = at('2026-11-18T12:00:00Z');
    const runs = [];
    for (let d = 0; d < 63; d += 1) {
      const when = new Date(now.getTime() - d * 86_400_000 - 5 * 3_600_000); // 19:00 UTC each day
      for (const tier of tiersFor(when)) {
        runs.push({ tier, target: 'chat', stamp: stampOf(when), at: when });
      }
    }
    const kept = surviving(runs, now);
    expect(kept.filter((r) => r.tier === 'daily')).toHaveLength(14);
    expect(kept.filter((r) => r.tier === 'weekly')).toHaveLength(8);
  });
});

describe('latest run and freshness', () => {
  const keys = [
    'daily/chat/20261116T190000Z/manifest.json',
    'daily/chat/20261117T190000Z/manifest.json',
    'daily/chat/20261117T190000Z/chat.messages.copy.gz',
    'daily/analytics/20261118T190000Z/manifest.json',
    'weekly/chat/20261115T190000Z/manifest.json',
  ];

  it('picks the newest manifest of the target', () => {
    expect(latestRun(keys, 'chat')?.stamp).toBe('20261117T190000Z');
  });

  it('a daily with no manifest is not a backup', () => {
    expect(latestRun(['daily/chat/20261118T190000Z/chat.messages.copy.gz'], 'chat')).toBeUndefined();
  });

  it('can be limited to a tier', () => {
    expect(latestRun(keys, 'chat', 'weekly')?.stamp).toBe('20261115T190000Z');
  });

  it('has no run for a target never backed up', () => {
    expect(latestRun(keys, 'supabase')).toBeUndefined();
  });

  it('is stale after the RPO plus two hours of grace, and when there is none', () => {
    const now = at('2026-11-18T20:00:00Z');
    expect(ageHours(at('2026-11-17T19:00:00Z'), now)).toBe(25);
    expect(isStale(at('2026-11-17T19:00:00Z'), now)).toBe(false);
    expect(isStale(at('2026-11-17T17:59:00Z'), now)).toBe(true);
    expect(isStale(undefined, now)).toBe(true);
    expect(STALE_AFTER_HOURS).toBe(26);
  });
});
