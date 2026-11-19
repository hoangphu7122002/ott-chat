import { describe, expect, it } from 'vitest';
import {
  adminLabel,
  classifyGrantError,
  classifyRevokeError,
  revokeBlock,
  validateGrantEmail,
} from './admins';

const admins = [{ userId: 'me' }, { userId: 'other' }];

describe('revokeBlock', () => {
  it('is never offered for yourself', () => {
    expect(revokeBlock({ userId: 'me' }, 'me', admins)).toBe('self');
  });

  it('is offered for someone else while more than one admin remains', () => {
    expect(revokeBlock({ userId: 'other' }, 'me', admins)).toBeNull();
  });

  it('is never offered for the only admin', () => {
    expect(revokeBlock({ userId: 'other' }, 'me', [{ userId: 'other' }])).toBe('last');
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

const err = (status?: number) => ({ code: 'X', message: 'm', ...(status === undefined ? {} : { status }) });

describe('error classification', () => {
  it('grant: 400 invalid, 404 no account, 429 rate limited, anything else generic', () => {
    expect(classifyGrantError(err(400))).toBe('invalid');
    expect(classifyGrantError(err(404))).toBe('noAccount');
    expect(classifyGrantError(err(429))).toBe('rateLimited');
    expect(classifyGrantError(err(500))).toBe('generic');
    expect(classifyGrantError(err())).toBe('generic');
  });

  it('revoke: 409 conflict, 404 not found, 429 rate limited, anything else generic', () => {
    expect(classifyRevokeError(err(409))).toBe('conflict');
    expect(classifyRevokeError(err(404))).toBe('notFound');
    expect(classifyRevokeError(err(429))).toBe('rateLimited');
    expect(classifyRevokeError(err(500))).toBe('generic');
  });
});
