import { describe, expect, it } from 'vitest';
import { randomUrlToken, uuidv7 } from '@ott/kernel';
import { createFriendQrRepository } from '@identity/adapters/outbound/store/friend-qr-repository.js';
import { db, sql } from './support.js';

/** D-175 — the friend QR store against real Postgres. Ids are random per test (D-90). */
const repository = createFriendQrRepository(db);
const now = new Date('2026-11-20T10:00:00.000Z');

describe('friend QR repository', () => {
  it('getOrCreate stores the candidate once and returns the same token afterwards', async () => {
    const userId = uuidv7();
    const first = await repository.getOrCreate(userId, randomUrlToken(), now);
    const second = await repository.getOrCreate(userId, randomUrlToken(), now);
    expect(first.ok && second.ok && first.value === second.value).toBe(true);
  });

  it('two concurrent first calls end up with one token, and both see it', async () => {
    const userId = uuidv7();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => repository.getOrCreate(userId, randomUrlToken(), now)),
    );
    const tokens = new Set(results.map((r) => (r.ok ? r.value : 'error')));
    expect(tokens.size).toBe(1);
    expect(tokens.has('error')).toBe(false);
    const rows = await sql`select 1 from identity.friend_qr_tokens where user_id = ${userId}`;
    expect(rows).toHaveLength(1);
  });

  it('findUserId resolves the current token', async () => {
    const userId = uuidv7();
    const token = await repository.getOrCreate(userId, randomUrlToken(), now);
    if (!token.ok) throw new Error('setup');
    const found = await repository.findUserId(token.value);
    expect(found.ok && found.value).toBe(userId);
  });

  it('rotate kills the old token at once and the new one resolves', async () => {
    const userId = uuidv7();
    const original = await repository.getOrCreate(userId, randomUrlToken(), now);
    if (!original.ok) throw new Error('setup');
    const fresh = randomUrlToken();
    expect((await repository.rotate(userId, fresh, now)).ok).toBe(true);

    const old = await repository.findUserId(original.value);
    const current = await repository.findUserId(fresh);
    expect(old.ok && old.value).toBeNull();
    expect(current.ok && current.value).toBe(userId);
    const rows = await sql<{ rotated_at: Date | null }[]>`
      select rotated_at from identity.friend_qr_tokens where user_id = ${userId}`;
    expect(rows[0]?.rotated_at).not.toBeNull();
  });

  it('a soft-deleted row resolves to nobody, and getOrCreate revives it with a new token', async () => {
    const userId = uuidv7();
    const original = await repository.getOrCreate(userId, randomUrlToken(), now);
    if (!original.ok) throw new Error('setup');
    await sql`update identity.friend_qr_tokens set deleted_at = now() where user_id = ${userId}`;

    const gone = await repository.findUserId(original.value);
    expect(gone.ok && gone.value).toBeNull();

    const revived = await repository.getOrCreate(userId, randomUrlToken(), now);
    expect(revived.ok && revived.value).not.toBe(original.value);
  });

  it('an unknown token resolves to null, not an error', async () => {
    const found = await repository.findUserId(randomUrlToken());
    expect(found.ok && found.value).toBeNull();
  });

  it('a token is unique: rotating to one another user holds fails without leaking it in the error', async () => {
    const a = uuidv7();
    const b = uuidv7();
    const taken = randomUrlToken();
    await repository.getOrCreate(a, taken, now);
    await repository.getOrCreate(b, randomUrlToken(), now);

    const clash = await repository.rotate(b, taken, now);
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(JSON.stringify(clash.error)).not.toContain(taken);
  });
});
