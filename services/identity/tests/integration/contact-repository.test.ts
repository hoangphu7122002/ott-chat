import { describe, expect, it } from 'vitest';
import { createContactRepository } from '@identity/adapters/outbound/store/contact-repository.js';
import { createTestProfile, db, sql } from './support.js';

const repository = createContactRepository(db);

const countEdge = async (ownerId: string, contactId: string): Promise<number> => {
  const rows = await sql<{ count: string }[]>`
    select count(*)::text as count from identity.contacts
     where owner_id = ${ownerId} and contact_id = ${contactId}`;
  return Number(rows[0]?.count ?? '0');
};

describe('the contact repository: add', () => {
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

describe('the contact repository: remove', () => {
  it('soft-deletes the edge rather than removing the row', async () => {
    const owner = await createTestProfile();
    const contact = await createTestProfile();
    await repository.add(owner.id, contact.id, new Date());

    const result = await repository.remove(owner.id, contact.id);

    expect(result.ok).toBe(true);
    const rows = await sql<{ deleted_at: Date | null }[]>`
      select deleted_at from identity.contacts
       where owner_id = ${owner.id} and contact_id = ${contact.id}`;
    expect(rows[0]?.deleted_at).not.toBeNull();
  });
});

describe('the contact repository: list', () => {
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
