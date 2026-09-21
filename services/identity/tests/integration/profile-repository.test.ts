import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { PostgresProfileRepository } from '../../internal/adapters/outbound/postgres/profile-repository.js';
import { createTestProfile, pool, softDeleteProfile } from './support.js';

const repository = new PostgresProfileRepository(pool);

describe('PostgresProfileRepository.findById', () => {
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

describe('PostgresProfileRepository.findByEmailOrName', () => {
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

describe('PostgresProfileRepository.updateDisplayName', () => {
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
