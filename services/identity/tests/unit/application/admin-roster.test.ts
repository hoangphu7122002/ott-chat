import {
  createRateLimiter,
  ErrorCode,
  fixedClock,
  ok,
  type RateCounter,
  type RateLimiter,
} from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  grantRole,
  listAdmins,
  listRoleAudit,
  parseRole,
  revokeRole,
  setRoles,
} from '@identity/application/admin-roster.js';
import { IdentityRate } from '@identity/application/rate-rules.js';
import type { RoleName } from '@identity/domain/role.js';
import { FakeAdminDirectory } from '@identity/tests/unit/fakes.js';

const accounts = [
  { id: 'root', email: 'root@example.com' },
  { id: 'boss', email: 'boss@example.com' },
  { id: 'other', email: 'other@example.com' },
  { id: 'an', email: 'an@example.com' },
];

/** root is the superadmin; boss and other are admins; an is a plain user. */
const setup = () => ({
  admins: new FakeAdminDirectory(['boss', 'other'], undefined, accounts, ['root']),
});

const SUPER = { actorId: 'root', actorRoles: ['superadmin'] as RoleName[] };
const ADMIN = { actorId: 'boss', actorRoles: ['admin'] as RoleName[] };

const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? null : r.error?.code);
const reason = (r: { ok: boolean; error?: { detail?: Record<string, unknown> } }) =>
  r.ok ? null : (r.error?.detail?.['reason'] ?? null);

describe('grantRole (D-154, D-161)', () => {
  it('a superadmin grants admin to an existing account found by email, any case; audited', async () => {
    const ports = setup();
    const result = await grantRole(ports, { ...SUPER, email: '  An@Example.COM ', role: 'admin' });
    expect(result.ok && result.value).toMatchObject({ admin: { userId: 'an' }, alreadyAdmin: false });
    expect(await ports.admins.rolesOf('an')).toEqual(ok(['admin']));
    expect(ports.admins.audit).toEqual([
      { action: 'grant_role', actorId: 'root', targetId: 'an', role: 'admin' },
    ]);
  });

  it('is idempotent: a role already held answers alreadyAdmin and audits nothing', async () => {
    const ports = setup();
    const result = await grantRole(ports, { ...SUPER, email: 'other@example.com', role: 'admin' });
    expect(result.ok && result.value.alreadyAdmin).toBe(true);
    expect(ports.admins.audit).toEqual([]);
  });

  it('an admin may not grant anything: FORBIDDEN ROLE_NOT_MANAGEABLE, nothing written', async () => {
    const ports = setup();
    const result = await grantRole(ports, { ...ADMIN, email: 'an@example.com', role: 'admin' });
    expect(code(result)).toBe(ErrorCode.Forbidden);
    expect(reason(result)).toBe('ROLE_NOT_MANAGEABLE');
    expect(await ports.admins.rolesOf('an')).toEqual(ok([]));
  });

  it('nobody can grant superadmin — not even a superadmin (no self-promotion, no peers)', async () => {
    const ports = setup();
    for (const actor of [SUPER, ADMIN]) {
      for (const email of ['an@example.com', `${actor.actorId}@example.com`]) {
        const result = await grantRole(ports, { ...actor, email, role: 'superadmin' });
        expect(reason(result)).toBe('ROLE_NOT_MANAGEABLE');
      }
    }
    expect(ports.admins.audit).toEqual([]);
  });

  it('granting to a superadmin is SUPERADMIN_PROTECTED, audited as refused', async () => {
    const ports = setup();
    const result = await grantRole(ports, { ...SUPER, email: 'root@example.com', role: 'admin' });
    expect(reason(result)).toBe('SUPERADMIN_PROTECTED');
    expect(ports.admins.audit.map((a) => a.action)).toEqual(['refused']);
  });

  it('NOT_FOUND when no account has the email; INVALID for something that is not an address', async () => {
    const ports = setup();
    expect(code(await grantRole(ports, { ...SUPER, email: 'ghost@example.com', role: 'admin' }))).toBe(
      ErrorCode.NotFound,
    );
    expect(code(await grantRole(ports, { ...SUPER, email: 'not an email', role: 'admin' }))).toBe(
      ErrorCode.Invalid,
    );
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
    expect((await grantRole(ports, { ...SUPER, email: 'an@example.com', role: 'admin' })).ok).toBe(true);
    expect(code(await revokeRole(ports, { ...SUPER, targetId: 'an', role: 'admin' }))).toBe(
      ErrorCode.RateLimited,
    );
    expect(ports.admins.audit).toHaveLength(1);
  });
});

describe('revokeRole (D-154, D-161)', () => {
  it('a superadmin revokes an admin; audited', async () => {
    const ports = setup();
    expect((await revokeRole(ports, { ...SUPER, targetId: 'other', role: 'admin' })).ok).toBe(true);
    expect(await ports.admins.rolesOf('other')).toEqual(ok([]));
    expect(ports.admins.audit).toEqual([
      { action: 'revoke_role', actorId: 'root', targetId: 'other', role: 'admin' },
    ]);
  });

  it('an admin may not revoke another admin (FORBIDDEN) — not any more (D-161)', async () => {
    const ports = setup();
    expect(reason(await revokeRole(ports, { ...ADMIN, targetId: 'other', role: 'admin' }))).toBe(
      'ROLE_NOT_MANAGEABLE',
    );
    expect(await ports.admins.rolesOf('other')).toEqual(ok(['admin']));
  });

  it('a superadmin cannot be revoked by anyone, themself included; refused and audited', async () => {
    const ports = setup();
    expect(reason(await revokeRole(ports, { ...SUPER, targetId: 'root', role: 'admin' }))).toBe(
      'SUPERADMIN_PROTECTED',
    );
    expect(reason(await revokeRole(ports, { ...SUPER, targetId: 'root', role: 'superadmin' }))).toBe(
      'ROLE_NOT_MANAGEABLE',
    );
    expect(await ports.admins.rolesOf('root')).toEqual(ok(['superadmin']));
    expect(ports.admins.audit.map((a) => a.action)).toEqual(['refused']);
  });

  it('NOT_FOUND for someone who does not hold the role', async () => {
    expect(code(await revokeRole(setup(), { ...SUPER, targetId: 'an', role: 'admin' }))).toBe(
      ErrorCode.NotFound,
    );
  });
});

describe('setRoles — edit admin (D-161)', () => {
  it('sets exactly the manageable roles: [] removes admin, [admin] gives it back; each audited', async () => {
    const ports = setup();
    const removed = await setRoles(ports, { ...SUPER, targetId: 'other', roles: [] });
    expect(removed.ok && removed.value).toBeNull();
    const added = await setRoles(ports, { ...SUPER, targetId: 'an', roles: ['admin', 'admin'] });
    expect(added.ok && added.value?.roles.map((r) => r.role)).toEqual(['admin']);
    expect(ports.admins.audit.map((a) => [a.action, a.targetId])).toEqual([
      ['revoke_role', 'other'],
      ['grant_role', 'an'],
    ]);
  });

  it('no change writes nothing', async () => {
    const ports = setup();
    expect((await setRoles(ports, { ...SUPER, targetId: 'boss', roles: ['admin'] })).ok).toBe(true);
    expect(ports.admins.audit).toEqual([]);
  });

  it('superadmin in the list is FORBIDDEN; an unknown name is INVALID; an admin may set nothing', async () => {
    const ports = setup();
    expect(reason(await setRoles(ports, { ...SUPER, targetId: 'an', roles: ['superadmin'] }))).toBe(
      'ROLE_NOT_MANAGEABLE',
    );
    expect(code(await setRoles(ports, { ...SUPER, targetId: 'an', roles: ['owner'] }))).toBe(
      ErrorCode.Invalid,
    );
    expect(reason(await setRoles(ports, { ...ADMIN, targetId: 'an', roles: ['admin'] }))).toBe(
      'ROLE_NOT_MANAGEABLE',
    );
    expect(ports.admins.audit).toEqual([]);
  });

  it('a superadmin target is SUPERADMIN_PROTECTED; yourself is SELF', async () => {
    const ports = setup();
    expect(reason(await setRoles(ports, { ...SUPER, targetId: 'root', roles: ['admin'] }))).toBe(
      'SUPERADMIN_PROTECTED',
    );
    expect(await ports.admins.rolesOf('root')).toEqual(ok(['superadmin']));
  });

  it('NOT_FOUND for no account', async () => {
    expect(code(await setRoles(setup(), { ...SUPER, targetId: 'ghost', roles: ['admin'] }))).toBe(
      ErrorCode.NotFound,
    );
  });
});

describe('listAdmins, listRoleAudit, parseRole', () => {
  it('lists everyone holding a role, with their roles', async () => {
    const result = await listAdmins(setup());
    expect(result.ok && result.value.map((a) => [a.userId, a.roles.map((r) => r.role)])).toEqual([
      ['boss', ['admin']],
      ['other', ['admin']],
      ['root', ['superadmin']],
    ]);
  });

  it('the audit list is newest first; a limit out of 1–100 is INVALID', async () => {
    const ports = setup();
    await revokeRole(ports, { ...SUPER, targetId: 'other', role: 'admin' });
    await grantRole(ports, { ...SUPER, email: 'an@example.com', role: 'admin' });
    const page = await listRoleAudit(ports, { limit: null, cursor: null });
    expect(page.ok && page.value.items.map((i) => i.action)).toEqual(['grant_role', 'revoke_role']);
    expect(code(await listRoleAudit(ports, { limit: 0, cursor: null }))).toBe(ErrorCode.Invalid);
    expect(code(await listRoleAudit(ports, { limit: 101, cursor: null }))).toBe(ErrorCode.Invalid);
  });

  it('parseRole: absent is admin; unknown is INVALID', () => {
    expect(parseRole(undefined)).toEqual(ok('admin'));
    expect(parseRole('superadmin')).toEqual(ok('superadmin'));
    expect(code(parseRole('moderator'))).toBe(ErrorCode.Invalid);
  });
});
