import { SignJWT } from 'jose';
import { isErr, isOk } from '@ott/kernel';
import { beforeAll, describe, expect, it } from 'vitest';
import type { verifyAccessToken as VerifyAccessToken } from '@platform/jwt.js';

const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const SECRET = 'unit-test-hs256-secret-do-not-use-in-prod';
const WRONG_SECRET = 'a-different-secret-that-must-not-verify';

const REQUIRED_ENV = {
  DATABASE_URL: 'postgres://localhost/test',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_JWT_ISSUER: ISSUER,
  SUPABASE_JWT_SECRET: SECRET,
  AWS_REGION: 'ap-southeast-1',
};

let verifyAccessToken: typeof VerifyAccessToken;
let signingKey: Uint8Array;
let wrongKey: Uint8Array;

beforeAll(async () => {
  Object.assign(process.env, REQUIRED_ENV);
  ({ verifyAccessToken } = await import('../src/jwt.js'));

  signingKey = new TextEncoder().encode(SECRET);
  wrongKey = new TextEncoder().encode(WRONG_SECRET);
});

async function sign(
  key: Uint8Array,
  overrides: { issuer?: string; expirationSeconds?: number } = {},
): Promise<string> {
  const builder = new SignJWT({ email: 'alice@example.com' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-1')
    .setIssuer(overrides.issuer ?? ISSUER)
    .setIssuedAt();
  return overrides.expirationSeconds !== undefined
    ? builder.setExpirationTime(overrides.expirationSeconds).sign(key)
    : builder.setExpirationTime('1h').sign(key);
}

describe('verifyAccessToken', () => {
  it('accepts a validly signed HS256 token from the configured issuer', async () => {
    const token = await sign(signingKey);

    const result = await verifyAccessToken(token);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual({ userId: 'user-1', email: 'alice@example.com' });
    }
  });

  it('rejects an expired token', async () => {
    const expiredAt = Math.floor(Date.now() / 1000) - 60;
    const token = await sign(signingKey, { expirationSeconds: expiredAt });

    const result = await verifyAccessToken(token);

    expect(isErr(result)).toBe(true);
  });

  it('rejects a token signed with the wrong secret', async () => {
    const token = await sign(wrongKey);

    const result = await verifyAccessToken(token);

    expect(isErr(result)).toBe(true);
  });

  it('rejects a token with the wrong issuer', async () => {
    const token = await sign(signingKey, { issuer: 'https://not-our-project.supabase.co/auth/v1' });

    const result = await verifyAccessToken(token);

    expect(isErr(result)).toBe(true);
  });

  it('rejects a malformed token string', async () => {
    const result = await verifyAccessToken('not-a-jwt');

    expect(isErr(result)).toBe(true);
  });

  it('never leaks the secret in the error detail', async () => {
    const token = await sign(wrongKey);

    const result = await verifyAccessToken(token);

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      const serialised = JSON.stringify(result.error);
      expect(serialised).not.toContain(SECRET);
    }
  });
});
