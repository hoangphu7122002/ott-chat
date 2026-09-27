import { describe, expect, it } from 'vitest';
import { createContactRepository } from '@identity/adapters/outbound/store/contact-repository.js';
import { uuidv7 } from '@ott/kernel';
import { createTestProfile, db, softDeleteProfile, sql } from './support.js';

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

/**
 * T10 — a saved contact carries the name identity has for them, joined from
 * `identity.profiles` in the same statement. Without it `GET /contacts` can
 * only answer with a UUID, while the search results beside it on the same
 * screen carry `displayName` and read correctly.
 */
describe('the contact repository: list resolves display names', () => {
  it('carries the contact’s display name', async () => {
    const owner = await createTestProfile();
    const contact = await createTestProfile({ displayName: 'Nguyễn Hoàng An' });
    await repository.add(owner.id, contact.id, new Date());

    const result = await repository.list(owner.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => [c.contactId, c.displayName])).toEqual([[contact.id, 'Nguyễn Hoàng An']]);
  });

  it('still resolves a SOFT-DELETED profile, with its name', async () => {
    // What keeps a reference resolvable here is the soft delete itself (AGENTS
    // rule 6, NFR-10). A contact whose account was deleted is still someone the
    // owner saved, and the row must not degrade to a UUID.
    const owner = await createTestProfile();
    const contact = await createTestProfile({ displayName: 'Trần Thị Bình' });
    await repository.add(owner.id, contact.id, new Date());

    await softDeleteProfile(contact.id);
    const result = await repository.list(owner.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const found = result.value.find((c) => c.contactId === contact.id);
    expect(found, 'a soft-deleted profile must still resolve, not disappear').toBeDefined();
    expect(found?.displayName).toBe('Trần Thị Bình');
  });

  it('keeps a contact identity has no profile for, with no name', async () => {
    // No foreign key (D-104): an edge can name an id with no profile row. A
    // `leftJoin`, so it reads back nameless rather than vanishing — the owner
    // still saved it and still has to be able to remove it.
    const owner = await createTestProfile();
    const ghost = uuidv7();
    await repository.add(owner.id, ghost, new Date());

    const result = await repository.list(owner.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const found = result.value.find((c) => c.contactId === ghost);
    expect(found).toBeDefined();
    expect(found?.displayName).toBeNull();
  });

  it('still leaves a REMOVED contact out — the edge’s own soft delete is filtered', async () => {
    const owner = await createTestProfile();
    const contact = await createTestProfile({ displayName: 'Lê Văn Cường' });
    await repository.add(owner.id, contact.id, new Date());
    await repository.remove(owner.id, contact.id);

    const result = await repository.list(owner.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => c.contactId)).not.toContain(contact.id);
  });
});
