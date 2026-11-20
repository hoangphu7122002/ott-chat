import { appError, err, ErrorCode, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { findPolicyViolation } from '@chat/application/find-banned-term.js';
import type { BannedTermSource } from '@chat/application/ports.js';
import { createBannedTerm } from '@chat/domain/banned-term.js';

const matchable = (raw: string) => {
  const parsed = createBannedTerm(raw);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
};

const source = (...terms: string[]): BannedTermSource => ({
  active: () => Promise.resolve(ok(terms.map(matchable))),
});

const builtIn = { check: (text: string) => (text.includes('idiot') ? 'idiot' : null) };

describe('findPolicyViolation (D-116, D-187)', () => {
  it('is clean with neither list configured', async () => {
    expect(await findPolicyViolation({}, ['anything'])).toBeNull();
  });

  it('answers the built-in term first, without reading the database', async () => {
    let reads = 0;
    const counting: BannedTermSource = {
      active: () => {
        reads += 1;
        return Promise.resolve(ok([matchable('sheep')]));
      },
    };
    expect(await findPolicyViolation({ policy: builtIn, bannedTerms: counting }, ['idiot sheep'])).toBe(
      'idiot',
    );
    expect(reads).toBe(0);
  });

  it('answers an admin term, accents ignored', async () => {
    const found = await findPolicyViolation({ bannedTerms: source('đồ khốn') }, ['mày là do khon']);
    expect(found).toBe('đồ khốn');
  });

  it('checks every text: a poll option is held to the list as well as the question', async () => {
    const found = await findPolicyViolation({ bannedTerms: source('scam') }, ['Lunch?', 'a scam', 'fine']);
    expect(found).toBe('scam');
  });

  it('FAILS OPEN when the list cannot be read', async () => {
    const down: BannedTermSource = {
      active: () => Promise.resolve(err(appError(ErrorCode.Unavailable, 'database down'))),
    };
    expect(await findPolicyViolation({ policy: builtIn, bannedTerms: down }, ['scam'])).toBeNull();
  });

  it('still applies the built-in floor when the database is down', async () => {
    const down: BannedTermSource = {
      active: () => Promise.resolve(err(appError(ErrorCode.Unavailable, 'database down'))),
    };
    expect(await findPolicyViolation({ policy: builtIn, bannedTerms: down }, ['idiot'])).toBe('idiot');
  });
});
