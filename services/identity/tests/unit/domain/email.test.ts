import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import {
  EMAIL_LOCAL_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  createEmail,
  isValidEmail,
} from '@identity/domain/email.js';

describe('Email', () => {
  it('normalises a valid address to lower case', () => {
    const result = createEmail('  Alice@Example.COM ');
    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.value).toBe('alice@example.com');
    }
  });

  it('accepts standard plus-tagged and subdomained addresses', () => {
    expect(isValidEmail('user.name+tag@sub.example.co.vn')).toBe(true);
  });

  it('rejects an address with no @', () => {
    const result = createEmail('not-an-email');
    expect(isErr(result)).toBe(true);
  });

  it('rejects an address with no domain dot', () => {
    const result = createEmail('alice@localhost');
    expect(isErr(result)).toBe(true);
  });

  it('rejects leading, trailing, or consecutive dots in local part', () => {
    expect(isErr(createEmail('.alice@example.com'))).toBe(true);
    expect(isErr(createEmail('alice.@example.com'))).toBe(true);
    expect(isErr(createEmail('al..ice@example.com'))).toBe(true);
  });

  it('rejects invalid domain labels and single-char TLDs', () => {
    expect(isErr(createEmail('alice@-example.com'))).toBe(true);
    expect(isErr(createEmail('alice@example-.com'))).toBe(true);
    expect(isErr(createEmail('alice@example.c'))).toBe(true);
  });

  it('rejects addresses exceeding local or total length limits', () => {
    const tooLongLocal = `${'a'.repeat(EMAIL_LOCAL_MAX_LENGTH + 1)}@example.com`;
    expect(isErr(createEmail(tooLongLocal))).toBe(true);

    const tooLongTotal = `alice@${'a'.repeat(62)}.${'b'.repeat(62)}.${'c'.repeat(62)}.${'d'.repeat(62)}.com`;
    expect(tooLongTotal.length).toBeGreaterThan(EMAIL_MAX_LENGTH);
    expect(isErr(createEmail(tooLongTotal))).toBe(true);
  });
});
