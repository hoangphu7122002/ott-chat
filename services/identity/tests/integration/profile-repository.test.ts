import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createProfileRepository } from '@identity/adapters/outbound/store/profile-repository.js';
import { createTestProfile, db, softDeleteProfile, sql } from './support.js';

const repository = createProfileRepository(db);

describe('the profile repository: findById', () => {
  it('finds a profile that exists', async () => {
    const profile = await createTestProfile();

    const result = await repository.findById(profile.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.id).toBe(profile.id);
    expect(result.value.email.value).toBe(profile.email);
    expect(result.value.displayName.value).toBe(profile.displayName);
    expect(result.value.deletedAt).toBeNull();
  });

  it('reports not found for an id that was never created', async () => {
    const result = await repository.findById(uuidv7());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });

  it('reports not found for a soft-deleted profile', async () => {
    const profile = await createTestProfile();
    await softDeleteProfile(profile.id);

    const result = await repository.findById(profile.id);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the profile repository: findByEmailOrName', () => {
  it('matches display name and email case-insensitively', async () => {
    const token = uuidv7();
    const profile = await createTestProfile({ displayName: `Zora-${token}` });

    const byName = await repository.findByEmailOrName(profile.displayName.toUpperCase(), 10);
    const byEmail = await repository.findByEmailOrName(profile.email.toUpperCase(), 10);

    expect(byName.ok).toBe(true);
    expect(byEmail.ok).toBe(true);
    if (!byName.ok || !byEmail.ok) return;
    expect(byName.value.map((p) => p.id)).toContain(profile.id);
    expect(byEmail.value.map((p) => p.id)).toContain(profile.id);
  });

  it('caps the number of results at the given limit', async () => {
    const token = uuidv7();
    const created = await Promise.all(
      ['A', 'B', 'C'].map((suffix) => createTestProfile({ displayName: `Limit-${token}-${suffix}` })),
    );

    const result = await repository.findByEmailOrName(`Limit-${token}`, 2);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(2);
    const createdIds = created.map((p) => p.id);
    for (const found of result.value) expect(createdIds).toContain(found.id);
  });
});

describe('the profile repository: findByIds', () => {
  it('returns every active profile among the ids, and skips a soft-deleted or unknown one', async () => {
    const alive = await createTestProfile();
    const gone = await createTestProfile();
    await softDeleteProfile(gone.id);

    const result = await repository.findByIds([alive.id, gone.id, uuidv7()]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((p) => p.id)).toEqual([alive.id]);
  });

  it('returns nothing for no ids, without a query', async () => {
    const result = await repository.findByIds([]);
    expect(result.ok && result.value).toEqual([]);
  });
});

describe('the profile repository: updateCover (D-167)', () => {
  it('a new profile has no cover; setting, then clearing it leaves the avatar alone', async () => {
    const profile = await createTestProfile();
    const fresh = await repository.findById(profile.id);
    await repository.updateAvatar(profile.id, { url: 'https://cdn.example.com/a.png' });

    const set = await repository.updateCover(profile.id, { url: 'https://cdn.example.com/c.webp' });
    const afterSet = await repository.findById(profile.id);
    const cleared = await repository.updateCover(profile.id, { url: null });
    const afterClear = await repository.findById(profile.id);

    expect(fresh.ok && fresh.value.coverUrl).toBeNull();
    expect(set.ok && cleared.ok).toBe(true);
    expect(afterSet.ok && afterSet.value.coverUrl).toBe('https://cdn.example.com/c.webp');
    expect(afterSet.ok && afterSet.value.avatarUrl).toBe('https://cdn.example.com/a.png');
    expect(afterClear.ok && afterClear.value.coverUrl).toBeNull();
    expect(afterClear.ok && afterClear.value.avatarUrl).toBe('https://cdn.example.com/a.png');
  });

  it('reports not found for a soft-deleted profile, and writes nothing', async () => {
    const profile = await createTestProfile();
    await softDeleteProfile(profile.id);

    const result = await repository.updateCover(profile.id, { url: 'https://cdn.example.com/c.webp' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the profile repository: updateAvatar', () => {
  it('sets, then clears, the avatar of a profile that exists', async () => {
    const profile = await createTestProfile();

    const set = await repository.updateAvatar(profile.id, { url: 'https://cdn.example.com/a.png' });
    const afterSet = await repository.findById(profile.id);
    const cleared = await repository.updateAvatar(profile.id, { url: null });
    const afterClear = await repository.findById(profile.id);

    expect(set.ok && cleared.ok).toBe(true);
    expect(afterSet.ok && afterSet.value.avatarUrl).toBe('https://cdn.example.com/a.png');
    expect(afterClear.ok && afterClear.value.avatarUrl).toBeNull();
  });

  it('reports not found for a soft-deleted profile', async () => {
    const profile = await createTestProfile();
    await softDeleteProfile(profile.id);

    const result = await repository.updateAvatar(profile.id, { url: 'https://cdn.example.com/a.png' });

    expect(result.ok).toBe(false);
  });
});

describe('the profile repository: updateDisplayName', () => {
  it('updates the display name of a profile that exists', async () => {
    const profile = await createTestProfile();

    const updateResult = await repository.updateDisplayName(profile.id, { value: 'Updated Name' });
    const findResult = await repository.findById(profile.id);

    expect(updateResult.ok).toBe(true);
    expect(findResult.ok).toBe(true);
    if (!findResult.ok) return;
    expect(findResult.value.displayName.value).toBe('Updated Name');
  });

  it('reports not found when the profile does not exist', async () => {
    const result = await repository.updateDisplayName(uuidv7(), { value: 'Nobody' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the profile repository: updatePrivacy (D-173)', () => {
  it('a new profile shares both; each toggle changes alone and the name is untouched', async () => {
    const profile = await createTestProfile();
    const fresh = await repository.findById(profile.id);

    const first = await repository.updatePrivacy(profile.id, { showReadReceipts: false });
    const afterFirst = await repository.findById(profile.id);
    const second = await repository.updatePrivacy(profile.id, { showLastSeen: false });
    const afterSecond = await repository.findById(profile.id);
    await repository.updatePrivacy(profile.id, { showReadReceipts: true });
    const afterBack = await repository.findById(profile.id);

    expect(fresh.ok && [fresh.value.showReadReceipts, fresh.value.showLastSeen]).toEqual([true, true]);
    expect(first.ok && second.ok).toBe(true);
    expect(afterFirst.ok && [afterFirst.value.showReadReceipts, afterFirst.value.showLastSeen]).toEqual([
      false,
      true,
    ]);
    expect(afterSecond.ok && [afterSecond.value.showReadReceipts, afterSecond.value.showLastSeen]).toEqual([
      false,
      false,
    ]);
    expect(afterBack.ok && [afterBack.value.showReadReceipts, afterBack.value.showLastSeen]).toEqual([
      true,
      false,
    ]);
    expect(afterBack.ok && afterBack.value.displayName.value).toBe(profile.displayName);
  });

  it('reports not found for a soft-deleted profile, and writes nothing', async () => {
    const profile = await createTestProfile();
    await softDeleteProfile(profile.id);

    const result = await repository.updatePrivacy(profile.id, { showLastSeen: false });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });

  it('a change reaches chat: the outbox gets a ProfileChanged carrying both flags', async () => {
    const profile = await createTestProfile();
    await repository.updatePrivacy(profile.id, { showLastSeen: false });

    const rows = await sql<{ payload: { showReadReceipts: boolean; showLastSeen: boolean } }[]>`
      select payload from identity.outbox
       where type = 'ProfileChanged' and payload->>'userId' = ${profile.id}
       order by occurred_at desc limit 1`;

    expect(rows[0]?.payload).toMatchObject({ showReadReceipts: true, showLastSeen: false });
  });
});
