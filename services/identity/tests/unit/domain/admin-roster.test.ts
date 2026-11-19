import { ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { checkRevocation } from '@identity/domain/admin-roster.js';
import { ADMIN_AUDIT_ACTIONS, isAdminAuditAction } from '@identity/domain/admin-audit.js';

const code = (r: ReturnType<typeof checkRevocation>) => (r.ok ? null : r.error.code);

describe('checkRevocation (D-154)', () => {
  const live = ['boss', 'other'];

  it('allows revoking another admin while someone else remains', () => {
    expect(checkRevocation({ actorId: 'boss', targetId: 'other', liveAdminIds: live }).ok).toBe(true);
  });

  it('yourself is CONFLICT, even when you are not the last', () => {
    expect(code(checkRevocation({ actorId: 'boss', targetId: 'boss', liveAdminIds: live }))).toBe(
      ErrorCode.Conflict,
    );
  });

  it('someone who is no live admin is NOT_FOUND', () => {
    expect(code(checkRevocation({ actorId: 'boss', targetId: 'ghost', liveAdminIds: live }))).toBe(
      ErrorCode.NotFound,
    );
  });

  it('the only live admin is CONFLICT, whoever asks', () => {
    expect(code(checkRevocation({ actorId: 'someone-else', targetId: 'boss', liveAdminIds: ['boss'] }))).toBe(
      ErrorCode.Conflict,
    );
  });
});

describe('admin audit actions', () => {
  it('knows grant and revoke next to the account actions', () => {
    expect(ADMIN_AUDIT_ACTIONS).toEqual(['lock', 'unlock', 'delete', 'grant', 'revoke']);
    expect(isAdminAuditAction('grant')).toBe(true);
    expect(isAdminAuditAction('promote')).toBe(false);
  });
});
