import { describe, expect, it } from 'vitest';
import { createMockAccountsService, seedAccounts } from './accountsService';

const NOW = new Date('2026-10-03T12:00:00Z');
const make = () => createMockAccountsService(seedAccounts(NOW), { now: () => NOW });

async function all(service: ReturnType<typeof make>, q?: string) {
  const first = await service.list({ q, limit: 1000 });
  if (!first.ok) throw new Error('list failed');
  return first.value.items;
}

describe('seed', () => {
  it('has locked, deleted and admin accounts, newest first', () => {
    const seed = seedAccounts(NOW);
    expect(seed.some((a) => a.lockedUntil !== null)).toBe(true);
    expect(seed.some((a) => a.deleted)).toBe(true);
    expect(seed.filter((a) => a.isAdmin).length).toBeGreaterThanOrEqual(1);
    const times = seed.map((a) => a.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
  });
});

describe('mock accounts list', () => {
  it('pages with a cursor until nextCursor is null', async () => {
    const service = make();
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.list({ limit: 20, cursor });
      if (!page.ok) throw new Error('list failed');
      seen.push(...page.value.items.map((a) => a.userId));
      cursor = page.value.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toHaveLength((await all(service)).length);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('searches email or name, ignoring accents', async () => {
    const service = make();
    expect((await all(service, 'nguyen')).map((a) => a.email)).toContain('an.nguyen@example.test');
    expect((await all(service, 'MINH ĐỨC')).map((a) => a.email)).toEqual(['duc.pham@example.test']);
    expect(await all(service, 'zzzz-no-match')).toEqual([]);
  });
});

describe('mock lock and unlock', () => {
  it('lock sets lockedUntil in the future, unlock clears it', async () => {
    const service = make();
    const target = (await all(service)).find((a) => a.email === 'an.nguyen@example.test');
    expect(target?.lockedUntil).toBeNull();

    expect((await service.lock(target!.userId, { reason: 'spam' })).ok).toBe(true);
    const locked = (await all(service)).find((a) => a.userId === target!.userId);
    expect(new Date(locked!.lockedUntil!).getTime()).toBeGreaterThan(NOW.getTime());

    expect((await service.unlock(target!.userId)).ok).toBe(true);
    expect((await all(service)).find((a) => a.userId === target!.userId)?.lockedUntil).toBeNull();
  });

  it('409 when targeting an admin or yourself, 404 for an unknown user', async () => {
    const service = make();
    const items = await all(service);
    const admin = items.find((a) => a.isAdmin && a.userId !== 'mock-admin-1');
    const results = await Promise.all([
      service.lock(admin!.userId, {}),
      service.unlock('mock-admin-1'),
      service.lock('nobody', {}),
    ]);
    expect(results.map((r) => (r.ok ? 0 : r.error.status))).toEqual([409, 409, 404]);
  });
});

describe('mock deleteAccount', () => {
  it('starts a pending deletion and marks the account deleted', async () => {
    const service = make();
    const target = (await all(service)).find((a) => a.email === 'an.nguyen@example.test');
    const result = await service.deleteAccount(target!.userId, { reason: 'abuse' });
    expect(result.ok && result.value.status).toBe('pending');
    const after = (await all(service)).find((a) => a.userId === target!.userId);
    expect(after?.deleted).toBe(true);
    expect(after?.deletion?.status).toBe('pending');
  });

  it('is idempotent for a running saga and restarts a blocked one', async () => {
    const service = make();
    const items = await all(service);
    const blocked = items.find((a) => a.deletion?.status === 'blocked');
    const done = items.find((a) => a.deletion?.status === 'completed');
    const again = await service.deleteAccount(done!.userId, {});
    expect(again.ok && again.value.status).toBe('completed');
    const retry = await service.deleteAccount(blocked!.userId, {});
    expect(retry.ok && retry.value.status).toBe('pending');
  });

  it('409 for an admin or yourself, 404 for an unknown user', async () => {
    const service = make();
    const admin = (await all(service)).find((a) => a.isAdmin && a.userId !== 'mock-admin-1');
    const results = await Promise.all([
      service.deleteAccount(admin!.userId, {}),
      service.deleteAccount('mock-admin-1', {}),
      service.deleteAccount('nobody', {}),
    ]);
    expect(results.map((r) => (r.ok ? 0 : r.error.status))).toEqual([409, 409, 404]);
  });
});
