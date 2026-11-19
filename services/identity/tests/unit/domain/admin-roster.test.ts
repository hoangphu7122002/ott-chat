import { describe, expect, it } from 'vitest';
import { toAdminEntry } from '@identity/domain/admin-roster.js';
import {
  ADMIN_AUDIT_ACTIONS,
  isAdminAuditAction,
  isRoleAuditAction,
  ROLE_AUDIT_ACTIONS,
} from '@identity/domain/admin-audit.js';

describe('toAdminEntry (D-161)', () => {
  const person = { userId: 'u', email: 'u@example.com', displayName: 'U' };

  it('orders grants oldest first; since and grantedBy are the earliest grant', () => {
    const entry = toAdminEntry(person, [
      { role: 'superadmin', since: new Date('2026-02-01'), grantedByEmail: null },
      { role: 'admin', since: new Date('2026-01-01'), grantedByEmail: 'root@example.com' },
    ]);
    expect(entry?.roles.map((r) => r.role)).toEqual(['admin', 'superadmin']);
    expect(entry?.since).toEqual(new Date('2026-01-01'));
    expect(entry?.grantedByEmail).toBe('root@example.com');
  });

  it('no grants is no entry', () => {
    expect(toAdminEntry(person, [])).toBeNull();
  });
});

describe('admin audit actions (D-126, D-154, D-161)', () => {
  it('knows the account actions, the old and new role actions, and refusals', () => {
    expect([...ADMIN_AUDIT_ACTIONS]).toEqual([
      'lock',
      'unlock',
      'delete',
      'grant',
      'revoke',
      'grant_role',
      'revoke_role',
      'refused',
    ]);
    expect(isAdminAuditAction('grant_role')).toBe(true);
    expect(isAdminAuditAction('promote')).toBe(false);
  });

  it('the role audit view lists role changes and refusals only', () => {
    expect([...ROLE_AUDIT_ACTIONS]).toEqual(['grant', 'revoke', 'grant_role', 'revoke_role', 'refused']);
    expect(isRoleAuditAction('lock')).toBe(false);
  });
});
