import { fixedClock, type RateLimiter } from '@ott/kernel';
import { ok, err, rateLimited } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  addBannedTerm,
  listBannedTerms,
  removeBannedTerm,
  renameBannedTerm,
} from '@chat/application/manage-banned-terms.js';
import { BANNED_TERMS_MAX, createBannedTerm } from '@chat/domain/banned-term.js';
import { FakeBannedTermRepository } from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-02-01T00:00:00Z');
const ADMIN = 'admin-1';

const setup = (seed: string[] = []) => {
  const terms = new FakeBannedTermRepository(
    seed.map((raw) => {
      const parsed = createBannedTerm(raw);
      if (!parsed.ok) throw new Error('bad seed');
      return parsed.value;
    }),
  );
  return { terms, builtIn: ['idiot', 'scam'], clock: fixedClock(NOW) };
};

const code = (result: { ok: boolean; error?: { code: string } }) => (result.ok ? 'ok' : result.error?.code);

describe('addBannedTerm (FR-7.1, D-187)', () => {
  it('adds a term, recording who and when', async () => {
    const ports = setup();
    const result = await addBannedTerm(ports, { term: ' Đồ Khốn ', actorId: ADMIN });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      term: 'Đồ Khốn',
      normalized: 'do khon',
      createdBy: ADMIN,
      createdAt: NOW,
    });
    expect(ports.terms.rows).toHaveLength(1);
  });

  it('refuses a term that is too short or too long (400)', async () => {
    const ports = setup();
    expect(code(await addBannedTerm(ports, { term: 'a', actorId: ADMIN }))).toBe('INVALID');
    expect(code(await addBannedTerm(ports, { term: 'x'.repeat(51), actorId: ADMIN }))).toBe('INVALID');
    expect(ports.terms.rows).toHaveLength(0);
  });

  it('a duplicate is CONFLICT, whatever its case and accents', async () => {
    const ports = setup(['đồ khốn']);
    expect(code(await addBannedTerm(ports, { term: 'DO KHON', actorId: ADMIN }))).toBe('CONFLICT');
  });

  it('a built-in term is CONFLICT: it is enforced already and is not in the table', async () => {
    const ports = setup();
    expect(code(await addBannedTerm(ports, { term: 'Idiot', actorId: ADMIN }))).toBe('CONFLICT');
    expect(ports.terms.rows).toHaveLength(0);
  });

  it('a removed term can be added again', async () => {
    const ports = setup(['scamx']);
    const row = ports.terms.rows[0]!;
    await removeBannedTerm(ports, { id: row.id, actorId: ADMIN });
    expect((await addBannedTerm(ports, { term: 'scamx', actorId: ADMIN })).ok).toBe(true);
  });

  it(`refuses the ${BANNED_TERMS_MAX + 1}th term`, async () => {
    const ports = setup(
      Array.from({ length: BANNED_TERMS_MAX }, (_, i) => `term${String(i).padStart(4, '0')}`),
    );
    expect(code(await addBannedTerm(ports, { term: 'one more', actorId: ADMIN }))).toBe('INVALID');
  });

  it('spends the admin rate budget before anything else, and stops when it is spent', async () => {
    const ports = setup();
    const limiter: RateLimiter = { take: () => Promise.resolve(err(rateLimited('slow down', 5))) };
    expect(code(await addBannedTerm({ ...ports, limiter }, { term: 'something', actorId: ADMIN }))).toBe(
      'RATE_LIMITED',
    );
    expect(ports.terms.rows).toHaveLength(0);
    const seen: string[] = [];
    const counting: RateLimiter = {
      take: (rule, key) => {
        seen.push(`${rule}:${key}`);
        return Promise.resolve(ok(undefined));
      },
    };
    await addBannedTerm({ ...ports, limiter: counting }, { term: 'something', actorId: ADMIN });
    expect(seen).toEqual(['chat.preference:admin-1']);
  });
});

describe('renameBannedTerm', () => {
  it('renames in place, keeping the id', async () => {
    const ports = setup(['mất dạy']);
    const id = ports.terms.rows[0]!.id;
    const result = await renameBannedTerm(ports, { id, term: 'vô học', actorId: ADMIN });
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value).toMatchObject({ id, term: 'vô học', normalized: 'vo hoc', updatedBy: ADMIN });
  });

  it('renaming a term to its own spelling again is allowed (a case fix)', async () => {
    const ports = setup(['mat day']);
    const id = ports.terms.rows[0]!.id;
    expect((await renameBannedTerm(ports, { id, term: 'mất dạy', actorId: ADMIN })).ok).toBe(true);
  });

  it('CONFLICT with another live term, NOT_FOUND for an unknown id, CONFLICT with a built-in', async () => {
    const ports = setup(['aa-one', 'bb-two']);
    const [a, b] = ports.terms.rows;
    expect(code(await renameBannedTerm(ports, { id: a!.id, term: 'BB-two', actorId: ADMIN }))).toBe(
      'CONFLICT',
    );
    expect(code(await renameBannedTerm(ports, { id: 'nope', term: 'whatever', actorId: ADMIN }))).toBe(
      'NOT_FOUND',
    );
    expect(code(await renameBannedTerm(ports, { id: b!.id, term: 'scam', actorId: ADMIN }))).toBe('CONFLICT');
  });

  it('validates the new term (400)', async () => {
    const ports = setup(['aa-one']);
    expect(
      code(await renameBannedTerm(ports, { id: ports.terms.rows[0]!.id, term: 'x', actorId: ADMIN })),
    ).toBe('INVALID');
  });
});

describe('removeBannedTerm and listBannedTerms', () => {
  it('removes softly, 404 the second time, and the list no longer shows it', async () => {
    const ports = setup(['aa-one', 'bb-two']);
    const id = ports.terms.rows[0]!.id;
    expect((await removeBannedTerm(ports, { id, actorId: ADMIN })).ok).toBe(true);
    expect(code(await removeBannedTerm(ports, { id, actorId: ADMIN }))).toBe('NOT_FOUND');
    const view = await listBannedTerms(ports);
    expect(view.ok && view.value.items.map((t) => t.term)).toEqual(['bb-two']);
    expect(ports.terms.rows).toHaveLength(2); // the row is kept: a soft delete
  });

  it('lists the built-in terms alongside', async () => {
    const view = await listBannedTerms(setup());
    expect(view.ok && view.value.builtIn).toEqual(['idiot', 'scam']);
  });
});
