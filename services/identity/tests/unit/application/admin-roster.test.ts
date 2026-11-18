import {
  createRateLimiter,
  ErrorCode,
  fixedClock,
  ok,
  type RateCounter,
  type RateLimiter,
} from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { grantAdmin, listAdmins, revokeAdmin } from '@identity/application/admin-roster.js';
import { IdentityRate } from '@identity/application/rate-rules.js';
import { FakeAdminDirectory } from '@identity/tests/unit/fakes.js';

const accounts = [
  { id: 'boss', email: 'boss@example.com' },
  { id: 'other', email: 'other@example.com' },
  { id: 'an', email: 'an@example.com' },
];

const setup = (admins: readonly string[] = ['boss', 'other']) => ({
  admins: new FakeAdminDirectory(admins, undefined, accounts),
});

const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? null : r.error?.code);

describe('grantAdmin (D-154)', () => {
  it('grants an existing account found by email, any case and padding, and audits the actor', async () => {
    const ports = setup();
    const result = await grantAdmin(ports, { actorId: 'boss', email: '  An@Example.COM ' });
    expect(result.ok && result.value).toMatchObject({ admin: { userId: 'an' }, alreadyAdmin: false });
    expect(await ports.admins.isAdmin('an')).toEqual(ok(true));
    expect(ports.admins.audit).toEqual([{ action: 'grant', actorId: 'boss', targetId: 'an' }]);
  });

  it('is idempotent: an admin already is one, and nothing more is audited', async () => {
    const ports = setup();
    const result = await grantAdmin(ports, { actorId: 'boss', email: 'other@example.com' });
    expect(result.ok && result.value.alreadyAdmin).toBe(true);
    expect(ports.admins.audit).toEqual([]);
  });

  it('NOT_FOUND when no account has the email; no account is created', async () => {
    const ports = setup();
    const result = await grantAdmin(ports, { actorId: 'boss', email: 'ghost@example.com' });
    expect(code(result)).toBe(ErrorCode.NotFound);
    const listed = await listAdmins(ports);
    expect(listed.ok && listed.value.map((a) => a.userId)).toEqual(['boss', 'other']);
    expect(ports.admins.audit).toEqual([]);
  });

  it('INVALID for something that is not an address, before the store is asked', async () => {
    const ports = setup();
    expect(code(await grantAdmin(ports, { actorId: 'boss', email: 'not an email' }))).toBe(ErrorCode.Invalid);
    expect(ports.admins.audit).toEqual([]);
  });

  it('is limited per caller: the N+1th change in the window is RATE_LIMITED and writes nothing', async () => {
    const rows = new Map<string, number>();
    const counter: RateCounter = {
      increment(key, windowStartMs) {
        const k = `${key}@${windowStartMs}`;
        rows.set(k, (rows.get(k) ?? 0) + 1);
        return Promise.resolve(ok(rows.get(k) as number));
      },
    };
    const limiter: RateLimiter = createRateLimiter({
      counter,
      clock: fixedClock(new Date('2026-01-01T00:00:30Z')),
      rules: { [IdentityRate.adminChange]: { limit: 1, windowSec: 60 } },
    });
    const ports = { ...setup(), limiter };
    expect((await grantAdmin(ports, { actorId: 'boss', email: 'an@example.com' })).ok).toBe(true);
    expect(code(await revokeAdmin(ports, { actorId: 'boss', targetId: 'an' }))).toBe(ErrorCode.RateLimited);
    expect(ports.admins.audit).toHaveLength(1);
  });
});

describe('revokeAdmin (D-154)', () => {
  it('revokes another admin and audits it', async () => {
    const ports = setup();
    expect((await revokeAdmin(ports, { actorId: 'boss', targetId: 'other' })).ok).toBe(true);
    expect(await ports.admins.isAdmin('other')).toEqual(ok(false));
    expect(ports.admins.audit).toEqual([{ action: 'revoke', actorId: 'boss', targetId: 'other' }]);
  });

  it('yourself is CONFLICT and nothing is written', async () => {
    const ports = setup();
    expect(code(await revokeAdmin(ports, { actorId: 'boss', targetId: 'boss' }))).toBe(ErrorCode.Conflict);
    expect(await ports.admins.isAdmin('boss')).toEqual(ok(true));
    expect(ports.admins.audit).toEqual([]);
  });

  it('the last remaining admin can never be revoked', async () => {
    const ports = setup(['boss']);
    expect(code(await revokeAdmin(ports, { actorId: 'other', targetId: 'boss' }))).toBe(ErrorCode.Conflict);
    expect(await ports.admins.isAdmin('boss')).toEqual(ok(true));
  });

  it('after a grant the new admin can be revoked; back to one, the rule bites again', async () => {
    const ports = setup(['boss']);
    await grantAdmin(ports, { actorId: 'boss', email: 'an@example.com' });
    expect((await revokeAdmin(ports, { actorId: 'boss', targetId: 'an' })).ok).toBe(true);
    expect(code(await revokeAdmin(ports, { actorId: 'an', targetId: 'boss' }))).toBe(ErrorCode.Conflict);
  });

  it('NOT_FOUND for someone who is no admin', async () => {
    expect(code(await revokeAdmin(setup(), { actorId: 'boss', targetId: 'an' }))).toBe(ErrorCode.NotFound);
  });
});

describe('listAdmins (D-154)', () => {
  it('lists the live admins', async () => {
    const result = await listAdmins(setup());
    expect(result.ok && result.value.map((a) => a.userId)).toEqual(['boss', 'other']);
  });
});
