import { describe, expect, it } from 'vitest';
import {
  DELETION_REASON_MAX,
  buildDeletionRequest,
  canConfirmDeletion,
  classifyDeletionError,
} from '@web/modules/profile/accountDeletionRules';

describe('canConfirmDeletion', () => {
  it('matches case-insensitively and ignores surrounding spaces', () => {
    expect(canConfirmDeletion('  An@Example.com ', 'an@example.com')).toBe(true);
  });
  it('rejects a different or empty entry', () => {
    expect(canConfirmDeletion('', 'an@example.com')).toBe(false);
    expect(canConfirmDeletion('an@example.co', 'an@example.com')).toBe(false);
  });
  it('never confirms when the account has no email', () => {
    expect(canConfirmDeletion('', '')).toBe(false);
  });
});

describe('buildDeletionRequest', () => {
  it('omits a blank reason', () => {
    expect(buildDeletionRequest(' a@b.c ', '   ')).toEqual({ confirmEmail: 'a@b.c' });
  });
  it('trims and caps the reason', () => {
    const request = buildDeletionRequest('a@b.c', ` ${'x'.repeat(DELETION_REASON_MAX + 10)} `);
    expect(request.reason).toHaveLength(DELETION_REASON_MAX);
  });
});

describe('classifyDeletionError', () => {
  it('maps the contract statuses', () => {
    expect(classifyDeletionError(400)).toBe('wrongEmail');
    expect(classifyDeletionError(409)).toBe('adminAccount');
    expect(classifyDeletionError(500)).toBe('generic');
    expect(classifyDeletionError(undefined)).toBe('generic');
  });
});
