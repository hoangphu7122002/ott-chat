import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createBannedTermRepository } from '@chat/adapters/outbound/store/banned-term-repository.js';
import { createCachedBannedTerms } from '@chat/adapters/outbound/store/banned-term-cache.js';
import { addBannedTerm, removeBannedTerm } from '@chat/application/manage-banned-terms.js';
import { createBannedTerm, findBannedTerm, type BannedTerm } from '@chat/domain/banned-term.js';
import { db, sql, testUserId } from './support.js';

const repo = createBannedTermRepository(db);

/** Each test spells its terms with a random tail (D-90), so parallel files never collide on the unique index. */
const unique = (stem: string): string => `${stem}${uuidv7().slice(-12)}`;

const make = (raw: string, by: string | null = testUserId()): BannedTerm => {
  const parsed = createBannedTerm(raw);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const at = new Date();
  return { id: uuidv7(), ...parsed.value, createdBy: by, createdAt: at, updatedBy: by, updatedAt: at };
};

const listed = async () => {
  const result = await repo.list();
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe('chat.banned_terms (D-187)', () => {
  it('the migration seeds Vietnamese terms, and they match accent-less text on whole words', async () => {
    const terms = await listed();
    expect(terms.length).toBeGreaterThanOrEqual(7);
    expect(terms.some((t) => t.term === 'địt mẹ mày' && t.normalized === 'dit me may')).toBe(true);
    // The seed's `normalized` column was typed by hand into SQL: it must equal what the code computes.
    for (const t of terms) {
      const parsed = createBannedTerm(t.term);
      expect(parsed.ok && parsed.value.normalized).toBe(t.normalized);
    }
    expect(findBannedTerm('mày là thang khon', terms)).toBe('thằng khốn');
  });

  it('the word-boundary migration removed the seeds that flag ordinary phrases, and only those', async () => {
    const live = await listed();
    for (const dropped of [
      'đụ má',
      'đụ mẹ',
      'đồ khốn',
      'lũ khốn',
      'thằng chó',
      'chó chết',
      'mất dạy',
      'vô học',
    ]) {
      expect(live.some((t) => t.term === dropped && t.createdBy === null)).toBe(false);
    }
    // The QA false positives, end to end against the seeded list.
    for (const phrase of [
      'vì lý do không có tiền',
      'đó không phải việc của tôi',
      'lũ không biết',
      'dù mà tôi bận',
      'dù mệt vẫn đi',
      'edit meeting',
      'mỗi tháng cho tôi 5 triệu',
    ]) {
      expect(findBannedTerm(phrase, live), phrase).toBeNull();
    }
  });

  it('create then list round-trips every column; a seeded term has no author', async () => {
    const term = make(unique('Round-Trip-'));
    expect((await repo.create(term)).ok).toBe(true);
    const found = (await listed()).find((t) => t.id === term.id);
    expect(found).toMatchObject({
      term: term.term,
      normalized: term.normalized,
      createdBy: term.createdBy,
      updatedBy: term.updatedBy,
    });
    expect(found?.createdAt.getTime()).toBe(term.createdAt.getTime());
    const seeded = (await listed()).find((t) => t.term === 'địt mẹ mày');
    expect(seeded?.createdBy).toBeNull();
  });

  it('a duplicate folded form is CONFLICT, even with other case and accents', async () => {
    const stem = unique('dup');
    expect((await repo.create(make(`${stem} Đồ`))).ok).toBe(true);
    const again = await repo.create(make(`${stem} DO`));
    expect(!again.ok && again.error.code).toBe('CONFLICT');
  });

  it('two concurrent creates of one term: exactly one wins (the index decides, not a prior read)', async () => {
    const raw = unique('race');
    const results = await Promise.all([repo.create(make(raw)), repo.create(make(raw))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ error: { code: 'CONFLICT' } });
  });

  it('rename keeps the id, records who, and CONFLICTs with another live term', async () => {
    const a = make(unique('ren-a-'));
    const b = make(unique('ren-b-'));
    await repo.create(a);
    await repo.create(b);
    const editor = testUserId();
    const renamed = await repo.rename(a.id, make(unique('ren-c-')), editor, new Date());
    expect(renamed.ok && renamed.value).toMatchObject({ id: a.id, updatedBy: editor });
    const clash = await repo.rename(
      a.id,
      { term: b.term.toUpperCase(), normalized: b.normalized },
      editor,
      new Date(),
    );
    expect(!clash.ok && clash.error.code).toBe('CONFLICT');
    const missing = await repo.rename(uuidv7(), make(unique('ren-d-')), editor, new Date());
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');
  });

  it('remove is soft: invisible to list, NOT_FOUND the second time, the row stays, and the spelling is free again', async () => {
    const term = make(unique('gone-'));
    await repo.create(term);
    expect((await repo.remove(term.id, testUserId(), new Date())).ok).toBe(true);
    expect((await listed()).some((t) => t.id === term.id)).toBe(false);
    const second = await repo.remove(term.id, testUserId(), new Date());
    expect(!second.ok && second.error.code).toBe('NOT_FOUND');
    const kept = await sql`select deleted_at from chat.banned_terms where id = ${term.id}`;
    expect(kept[0]?.['deleted_at']).not.toBeNull();
    expect((await repo.create(make(term.term))).ok).toBe(true);
  });

  it('a removed term cannot be renamed', async () => {
    const term = make(unique('ghost-'));
    await repo.create(term);
    await repo.remove(term.id, testUserId(), new Date());
    const result = await repo.rename(term.id, make(unique('ghost2-')), testUserId(), new Date());
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('through the cache: an added term is enforced at once on this instance, a removed one stops', async () => {
    const store = createCachedBannedTerms(repo, { nowMs: Date.now, warn: () => undefined });
    const admin = testUserId();
    const raw = unique('cached-');
    const clock = { now: () => new Date() };
    const added = await addBannedTerm({ terms: store, builtIn: [], clock }, { term: raw, actorId: admin });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const active = async () => {
      const r = await store.active();
      return r.ok ? r.value : [];
    };
    expect(findBannedTerm(`hello ${raw.toUpperCase()}`, await active())).toBe(raw);

    await removeBannedTerm({ terms: store, builtIn: [], clock }, { id: added.value.id, actorId: admin });
    expect(findBannedTerm(`hello ${raw}`, await active())).toBeNull();
  });
});
