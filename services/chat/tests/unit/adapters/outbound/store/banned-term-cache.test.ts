import { appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createCachedBannedTerms } from '@chat/adapters/outbound/store/banned-term-cache.js';
import { createBannedTerm } from '@chat/domain/banned-term.js';
import { FakeBannedTermRepository } from '@chat/tests/unit/fakes.js';

const matchable = (raw: string) => {
  const parsed = createBannedTerm(raw);
  if (!parsed.ok) throw new Error('bad term');
  return parsed.value;
};

const setup = (seed: string[] = ['alpha']) => {
  const inner = new FakeBannedTermRepository(seed.map(matchable));
  let now = 1_000_000;
  const warnings: string[] = [];
  const store = createCachedBannedTerms(inner, { nowMs: () => now, warn: (m) => warnings.push(m) });
  return { inner, store, warnings, tick: (ms: number) => (now += ms) };
};

const terms = async (store: ReturnType<typeof setup>['store']) => {
  const result = await store.active();
  if (!result.ok) throw new Error('active() must not fail');
  return result.value.map((t) => t.term);
};

describe('the 60 s banned-term cache (D-187)', () => {
  it('reads the table once and serves the next sends from memory', async () => {
    const { inner, store } = setup();
    expect(await terms(store)).toEqual(['alpha']);
    expect(await terms(store)).toEqual(['alpha']);
    expect(inner.listCalls).toBe(1);
  });

  it('re-reads after 60 s, not before', async () => {
    const { inner, store, tick } = setup();
    await terms(store);
    tick(59_000);
    await terms(store);
    expect(inner.listCalls).toBe(1);
    tick(1_001);
    await terms(store);
    expect(inner.listCalls).toBe(2);
  });

  it('shares one read between concurrent first sends', async () => {
    const { inner, store } = setup();
    await Promise.all([store.active(), store.active(), store.active()]);
    expect(inner.listCalls).toBe(1);
  });

  it('a write through it is enforced at once on this instance', async () => {
    const { store } = setup();
    expect(await terms(store)).toEqual(['alpha']);
    const created = matchable('beta');
    const at = new Date();
    await store.create({
      id: '0192f0a0-0000-7000-8000-000000000001',
      ...created,
      createdBy: 'a',
      createdAt: at,
      updatedBy: 'a',
      updatedAt: at,
    });
    expect(await terms(store)).toEqual(['alpha', 'beta']);
  });

  it('a rename and a remove drop the cache too; a refused write does not', async () => {
    const { inner, store } = setup(['alpha', 'beta']);
    await terms(store);
    const [first] = inner.rows;
    await store.rename(first!.id, matchable('gamma'), 'a', new Date());
    expect(await terms(store)).toEqual(['gamma', 'beta']);
    await store.remove(first!.id, 'a', new Date());
    expect(await terms(store)).toEqual(['beta']);
    const callsBefore = inner.listCalls;
    await store.remove('unknown', 'a', new Date()); // NOT_FOUND
    await terms(store);
    expect(inner.listCalls).toBe(callsBefore);
  });

  it('list() reads the table, not the cache', async () => {
    const { inner, store } = setup();
    await terms(store);
    await store.list();
    expect(inner.listCalls).toBe(2);
  });

  it('FAILS OPEN: a failed read is logged and answers no extra terms, never an error', async () => {
    const { inner, store, warnings } = setup();
    inner.failList = appError(ErrorCode.Unavailable, 'database down');
    expect(await terms(store)).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it('after a failure keeps the last good list, and does not hammer a down database', async () => {
    const { inner, store, tick } = setup();
    await terms(store);
    tick(61_000);
    inner.failList = appError(ErrorCode.Unavailable, 'database down');
    expect(await terms(store)).toEqual(['alpha']);
    await terms(store);
    await terms(store);
    expect(inner.listCalls).toBe(2); // the good read, the one failure; the rest wait 5 s
    tick(5_001);
    expect(await terms(store)).toEqual(['alpha']);
    expect(inner.listCalls).toBe(3);
  });

  it('survives a repository that throws', async () => {
    const { inner, store, warnings } = setup();
    inner.list = () => Promise.reject(new Error('boom'));
    expect(await terms(store)).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});
