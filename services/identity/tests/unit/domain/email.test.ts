import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createEmail } from '../../../internal/domain/email.js';

describe('Email', () => {
  it('normalises a valid address to lower case', () => {
    const result = createEmail('  Alice@Example.COM ');
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.value).toBe('alice@example.com');
    }
  });

  it('rejects an address with no @', () => {
    const result = createEmail('not-an-email');
    expect(isErr(result)).toBe(true);
  });

  it('rejects an address with no domain dot', () => {
    const result = createEmail('alice@localhost');
    expect(isErr(result)).toBe(true);
  });
});
