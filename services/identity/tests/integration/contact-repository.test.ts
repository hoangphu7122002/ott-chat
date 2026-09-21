import { describe, expect, it } from 'vitest';
import { PostgresContactRepository } from '../../internal/adapters/outbound/postgres/contact-repository.js';
import { createTestProfile, pool } from './support.js';

const repository = new PostgresContactRepository(pool);

const countEdge = async (ownerId: string, contactId: string): Promise<number> => {
  const result = await pool.query<{ count: string }>(
    `select count(*)::text as count from identity.contacts where owner_id = $1 and contact_id = $2`,
    [ownerId, contactId],
  );
  return Number(result.rows[0]?.count ?? '0');
};

describe('PostgresContactRepository.add', () => {
  it('is idempotent: adding the same pair twice leaves one row', async () => {
    const owner = await createTestProfile();
    const contact = await createTestProfile();

    const first = await repository.add(owner.id, contact.id, new Date());
    const second = await repository.add(owner.id, contact.id, new Date());

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(await countEdge(owner.id, contact.id)).toBe(1);
  });
});

describe('PostgresContactRepository.remove', () => {
  it('soft-deletes the edge rather than removing the row', async () => {
    const owner = await createTestProfile();
    const contact = await createTestProfile();
    await repository.add(owner.id, contact.id, new Date());

    const result = await repository.remove(owner.id, contact.id);

    expect(result.ok).toBe(true);
    const row = await pool.query<{ deleted_at: Date | null }>(
      `select deleted_at from identity.contacts where owner_id = $1 and contact_id = $2`,
      [owner.id, contact.id],
    );
    expect(row.rows[0]?.deleted_at).not.toBeNull();
  });
});

describe('PostgresContactRepository.list', () => {
  it('excludes removed contacts', async () => {
    const owner = await createTestProfile();
    const kept = await createTestProfile();
    const removed = await createTestProfile();
    await repository.add(owner.id, kept.id, new Date());
    await repository.add(owner.id, removed.id, new Date());
    await repository.remove(owner.id, removed.id);

    const result = await repository.list(owner.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const contactIds = result.value.map((c) => c.contactId);
    expect(contactIds).toContain(kept.id);
    expect(contactIds).not.toContain(removed.id);
  });
});
