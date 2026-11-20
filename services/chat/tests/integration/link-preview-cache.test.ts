import { describe, expect, it } from 'vitest';
import { createLinkPreviewCache, urlHashOf } from '@chat/adapters/outbound/store/link-preview-cache.js';
import { db, sql } from './support.js';

const cache = createLinkPreviewCache(db);
const unique = () => `https://example.com/${crypto.randomUUID()}`;
const NOW = new Date('2026-06-01T10:00:00Z');
const in1h = new Date(NOW.getTime() + 3_600_000);

describe('the link-preview cache (FR-5.16, D-178)', () => {
  it('keys a URL by the sha-256 of its normalised form', () => {
    expect(urlHashOf('https://example.com/')).toMatch(/^[0-9a-f]{64}$/);
    expect(urlHashOf('https://example.com/')).toBe(urlHashOf('https://example.com/'));
    expect(urlHashOf('https://example.com/a')).not.toBe(urlHashOf('https://example.com/b'));
  });

  it('answers null for a URL never saved', async () => {
    expect(await cache.find(unique(), NOW)).toEqual({ ok: true, value: null });
  });

  it('saves and finds a card, optional fields staying absent', async () => {
    const url = unique();
    await cache.save(url, { status: 'ok', metadata: { title: 'T', description: 'D' } }, NOW, in1h);
    expect(await cache.find(url, NOW)).toEqual({
      ok: true,
      value: { status: 'ok', metadata: { title: 'T', description: 'D' } },
    });
  });

  it('keeps a negative answer as "none"', async () => {
    const url = unique();
    await cache.save(url, { status: 'none' }, NOW, in1h);
    expect(await cache.find(url, NOW)).toEqual({ ok: true, value: { status: 'none' } });
  });

  it('ignores an expired row (the TTL), from the instant it expires', async () => {
    const url = unique();
    await cache.save(url, { status: 'ok', metadata: { title: 'T' } }, NOW, in1h);
    expect((await cache.find(url, new Date(in1h.getTime() - 1))).ok).toBe(true);
    const justBefore = await cache.find(url, new Date(in1h.getTime() - 1));
    expect(justBefore.ok && justBefore.value).not.toBeNull();
    expect(await cache.find(url, in1h)).toEqual({ ok: true, value: null });
    expect(await cache.find(url, new Date(in1h.getTime() + 1))).toEqual({ ok: true, value: null });
  });

  it('a second save replaces the first: one row per URL', async () => {
    const url = unique();
    await cache.save(url, { status: 'none' }, NOW, in1h);
    await cache.save(url, { status: 'ok', metadata: { title: 'Now it exists' } }, NOW, in1h);
    expect(await cache.find(url, NOW)).toEqual({
      ok: true,
      value: { status: 'ok', metadata: { title: 'Now it exists' } },
    });
    const rows = await sql<
      { count: string }[]
    >`select count(*)::text as count from chat.link_previews where url = ${url}`;
    expect(rows[0]?.count).toBe('1');
  });

  it('never holds anything but the card text: no image column exists', async () => {
    const columns = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns where table_schema = 'chat' and table_name = 'link_previews'`;
    expect(columns.map((c) => c.column_name).sort()).toEqual(
      [
        'deleted_at',
        'description',
        'expires_at',
        'fetched_at',
        'site_name',
        'status',
        'title',
        'url',
        'url_hash',
      ].sort(),
    );
  });
});
