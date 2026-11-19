import { ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  can,
  checkAccountAction,
  checkRoleChange,
  knownRoles,
  manageableRoles,
  PERMISSIONS,
  permissionsOf,
  rankOf,
  ROLE_NAMES,
  ROLES,
  type RoleName,
} from '@identity/domain/role.js';
import type { AdminPermission, AdminRole } from '@identity/contract/api/admin.js';

const reason = (r: { ok: boolean; error?: { detail?: Record<string, unknown> } }) =>
  r.ok ? null : (r.error?.detail?.['reason'] ?? null);
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? null : r.error?.code);

const ADMIN: RoleName[] = ['admin'];
const SUPER: RoleName[] = ['superadmin'];

describe('the permission map (D-161)', () => {
  it('a plain user (no role) can do nothing', () => {
    expect(permissionsOf([])).toEqual([]);
    for (const p of PERMISSIONS) expect(can([], p)).toBe(false);
  });

  it('an admin runs the app but cannot manage roles or read the role audit', () => {
    expect(can(ADMIN, 'admin.access')).toBe(true);
    expect(can(ADMIN, 'accounts.lock')).toBe(true);
    expect(can(ADMIN, 'roles.view')).toBe(true);
    expect(can(ADMIN, 'roles.manage')).toBe(false);
    expect(can(ADMIN, 'audit.view')).toBe(false);
  });

  it('a superadmin includes everything an admin has, by rank, without holding admin', () => {
    expect(permissionsOf(SUPER)).toEqual([...PERMISSIONS]);
    for (const p of permissionsOf(ADMIN)) expect(can(SUPER, p)).toBe(true);
  });

  it('roles are additive: holding both is the same as the higher one', () => {
    expect(permissionsOf(['admin', 'superadmin'])).toEqual(permissionsOf(SUPER));
  });

  it('rank: superadmin > admin > user', () => {
    expect(rankOf(SUPER)).toBeGreaterThan(rankOf(ADMIN));
    expect(rankOf(ADMIN)).toBeGreaterThan(rankOf([]));
  });

  it('unknown role names from the database are ignored (fail closed)', () => {
    expect(knownRoles(['admin', 'owner', 'god'])).toEqual(['admin']);
  });

  it('the contract names every role and permission the domain has', () => {
    // A domain value missing from the contract union fails to compile here.
    const roles: readonly AdminRole[] = ROLE_NAMES;
    const permissions: readonly AdminPermission[] = PERMISSIONS;
    expect(roles.length).toBe(Object.keys(ROLES).length);
    expect(permissions.length).toBeGreaterThan(0);
  });
});

describe('manageableRoles — strictly below your own rank (D-161)', () => {
  it('a superadmin manages admin, never superadmin', () => {
    expect(manageableRoles(SUPER)).toEqual(['admin']);
  });

  it('an admin and a plain user manage nothing', () => {
    expect(manageableRoles(ADMIN)).toEqual([]);
    expect(manageableRoles([])).toEqual([]);
  });

  it('superadmin is never assignable, whatever ranks are added later', () => {
    expect(ROLES.superadmin.assignable).toBe(false);
  });
});

describe('checkRoleChange (D-161)', () => {
  const change = (actorRoles: RoleName[], targetRoles: RoleName[], role: RoleName, self = false) =>
    checkRoleChange({ actorId: 'a', actorRoles, targetId: self ? 'a' : 't', targetRoles, role });

  it('a superadmin may grant or revoke admin on someone else', () => {
    expect(change(SUPER, [], 'admin').ok).toBe(true);
    expect(change(SUPER, ADMIN, 'admin').ok).toBe(true);
  });

  it('no self-promotion: superadmin is ROLE_NOT_MANAGEABLE for everyone', () => {
    expect(reason(change(SUPER, [], 'superadmin'))).toBe('ROLE_NOT_MANAGEABLE');
    expect(reason(change(ADMIN, ADMIN, 'superadmin', true))).toBe('ROLE_NOT_MANAGEABLE');
    expect(code(change(ADMIN, [], 'admin'))).toBe(ErrorCode.Forbidden);
  });

  it('a superadmin target is SUPERADMIN_PROTECTED — themself included', () => {
    expect(reason(change(SUPER, SUPER, 'admin'))).toBe('SUPERADMIN_PROTECTED');
    expect(reason(change(SUPER, SUPER, 'admin', true))).toBe('SUPERADMIN_PROTECTED');
  });

  it('yourself is SELF', () => {
    expect(reason(change(SUPER, ADMIN, 'admin', true))).toBe('SELF');
  });
});

describe('checkAccountAction — lock, unlock, delete (D-126, D-161)', () => {
  const act = (actorRoles: RoleName[], targetRoles: RoleName[], self = false) =>
    checkAccountAction({
      actorId: 'a',
      actorRoles,
      targetId: self ? 'a' : 't',
      targetRoles,
      permission: 'accounts.lock',
      what: 'lock',
    });

  it('an admin or superadmin may act on a plain user', () => {
    expect(act(ADMIN, []).ok).toBe(true);
    expect(act(SUPER, []).ok).toBe(true);
  });

  it('nobody may act on a superadmin, not even that superadmin', () => {
    expect(reason(act(ADMIN, SUPER))).toBe('SUPERADMIN_PROTECTED');
    expect(reason(act(SUPER, SUPER))).toBe('SUPERADMIN_PROTECTED');
    expect(reason(act(SUPER, SUPER, true))).toBe('SUPERADMIN_PROTECTED');
  });

  it('nobody may act on a role holder (revoke first) or on themself', () => {
    expect(reason(act(SUPER, ADMIN))).toBe('HOLDS_ROLE');
    expect(reason(act(ADMIN, ADMIN, true))).toBe('SELF');
  });

  it('FORBIDDEN without the permission', () => {
    expect(code(act([], []))).toBe(ErrorCode.Forbidden);
  });
});
