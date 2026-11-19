import { describe, expect, it } from 'vitest';
import type { AdminEntryDto, AdminMeDto, AdminRole } from '@identity/contract/api/admin';
import {
  adminLabel,
  auditKind,
  auditRole,
  classifyChangeError,
  classifyGrantError,
  currentCursor,
  editableRoles,
  filterAdmins,
  firstAuditPage,
  newerPage,
  nextRoles,
  olderPage,
  rolesChanged,
  rowBlock,
  validateGrantEmail,
} from './admins';

const SUPER: Pick<AdminMeDto, 'userId' | 'permissions' | 'manageableRoles'> = {
  userId: 'root',
  permissions: ['admin.access', 'roles.view', 'roles.manage', 'audit.view'],
  manageableRoles: ['admin'],
};
const ADMIN: typeof SUPER = {
  userId: 'boss',
  permissions: ['admin.access', 'roles.view'],
  manageableRoles: [],
};

const person = (userId: string, roles: AdminRole[], extra: Partial<AdminEntryDto> = {}): AdminEntryDto => ({
  userId,
  email: `${userId}@x.test`,
  displayName: userId,
  roles: roles.map((role) => ({ role, since: '2026-11-01T00:00:00Z', grantedByEmail: null })),
  since: '2026-11-01T00:00:00Z',
  grantedByEmail: null,
  ...extra,
});

describe('rowBlock (D-161): what a row offers, in the order the server checks', () => {
  it('without roles.manage nothing is offered, whoever the row is', () => {
    expect(rowBlock(person('x', ['admin']), ADMIN)).toBe('noPermission');
  });

  it('a superadmin row is never offered, not even your own', () => {
    expect(rowBlock(person('other-root', ['superadmin']), SUPER)).toBe('superadmin');
    expect(rowBlock(person('root', ['superadmin']), SUPER)).toBe('superadmin');
    expect(rowBlock(person('both', ['admin', 'superadmin']), SUPER)).toBe('superadmin');
  });

  it('your own row is not offered; another admin is', () => {
    expect(rowBlock(person('root', ['admin']), SUPER)).toBe('self');
    expect(rowBlock(person('x', ['admin']), SUPER)).toBeNull();
  });
});

describe('editing roles', () => {
  it('offers only what /admin/me says may be granted, never superadmin', () => {
    expect(editableRoles(SUPER)).toEqual(['admin']);
    expect(editableRoles(ADMIN)).toEqual([]);
    expect(editableRoles({ manageableRoles: ['admin', 'superadmin'] })).toEqual(['admin']);
  });

  it('sends the chosen manageable roles only, and knows when nothing changed', () => {
    expect(nextRoles(new Set<AdminRole>(['admin', 'superadmin']), SUPER)).toEqual(['admin']);
    expect(rolesChanged(person('x', ['admin']), ['admin'], SUPER)).toBe(false);
    expect(rolesChanged(person('x', ['admin']), [], SUPER)).toBe(true);
    expect(rolesChanged(person('x', []), ['admin'], SUPER)).toBe(true);
  });
});

describe('filterAdmins', () => {
  const list = [
    person('a', ['admin'], { displayName: 'Nguyễn Văn An', email: 'an@x.test' }),
    person('b', ['superadmin'], { displayName: 'Bình', email: 'binh@x.test' }),
  ];

  it('matches name, email or role, ignoring case and accents; empty shows all', () => {
    expect(filterAdmins(list, 'nguyen').map((a) => a.userId)).toEqual(['a']);
    expect(filterAdmins(list, 'BINH@').map((a) => a.userId)).toEqual(['b']);
    expect(filterAdmins(list, 'superadmin').map((a) => a.userId)).toEqual(['b']);
    expect(filterAdmins(list, 'admin').map((a) => a.userId)).toEqual(['a', 'b']);
    expect(filterAdmins(list, '  ')).toHaveLength(2);
  });
});

describe('adminLabel', () => {
  it('prefers the display name and falls back to the email', () => {
    expect(adminLabel({ displayName: 'An', email: 'an@x.test' })).toBe('An');
    expect(adminLabel({ displayName: '  ', email: 'an@x.test' })).toBe('an@x.test');
  });
});

describe('validateGrantEmail', () => {
  it('trims and lower-cases a valid address', () => {
    expect(validateGrantEmail('  An@Example.COM ')).toEqual({ email: 'an@example.com' });
  });

  it('refuses something that is not an address, without asking the server', () => {
    expect(validateGrantEmail('')).toEqual({ error: 'invalid' });
    expect(validateGrantEmail('an')).toEqual({ error: 'invalid' });
    expect(validateGrantEmail('an@')).toEqual({ error: 'invalid' });
  });
});

const err = (status?: number, reason?: string) => ({
  code: 'X',
  message: 'm',
  ...(status === undefined ? {} : { status }),
  ...(reason === undefined ? {} : { reason }),
});

describe('error classification', () => {
  it('grant: unknown email, a superadmin, not allowed, and the rest', () => {
    expect(classifyGrantError(err(400))).toBe('invalid');
    expect(classifyGrantError(err(404))).toBe('noAccount');
    expect(classifyGrantError(err(409, 'SUPERADMIN_PROTECTED'))).toBe('superadmin');
    expect(classifyGrantError(err(403, 'ROLE_NOT_MANAGEABLE'))).toBe('forbidden');
    expect(classifyGrantError(err(429))).toBe('rateLimited');
    expect(classifyGrantError(err(500))).toBe('generic');
    expect(classifyGrantError(err())).toBe('generic');
  });

  it('remove / edit: the reason first, then the status', () => {
    expect(classifyChangeError(err(409, 'SUPERADMIN_PROTECTED'))).toBe('superadmin');
    expect(classifyChangeError(err(409, 'SELF'))).toBe('self');
    expect(classifyChangeError(err(404))).toBe('notFound');
    expect(classifyChangeError(err(403))).toBe('forbidden');
    expect(classifyChangeError(err(429))).toBe('rateLimited');
    expect(classifyChangeError(err(500))).toBe('generic');
  });
});

describe('the role audit view', () => {
  it('names each action; D-154 rows without a role were about admin', () => {
    expect(auditKind({ action: 'grant_role' })).toBe('granted');
    expect(auditKind({ action: 'revoke' })).toBe('revoked');
    expect(auditKind({ action: 'refused' })).toBe('refused');
    expect(auditRole({ action: 'grant', role: null })).toBe('admin');
    expect(auditRole({ action: 'revoke_role', role: 'admin' })).toBe('admin');
  });

  it('pages older with the server cursor and back newer without one', () => {
    expect(currentCursor(firstAuditPage)).toBeNull();
    const second = olderPage(firstAuditPage, 'c1');
    expect(currentCursor(second)).toBe('c1');
    expect(olderPage(second, null)).toBe(second);
    expect(currentCursor(newerPage(second))).toBeNull();
    expect(newerPage(firstAuditPage)).toBe(firstAuditPage);
  });
});
