import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { JWTVerifyGetKey, KeyLike } from 'jose';
import { isErr, isOk } from '@ott/kernel';
import { beforeAll, describe, expect, it } from 'vitest';
import type { verifyAccessToken as VerifyAccessToken } from '../src/jwt.js';

const ISSUER = 'http://127.0.0.1:54321/auth/v1';

const REQUIRED_ENV = {
  DATABASE_URL: 'postgres://localhost/test',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_JWT_ISSUER: ISSUER,
  AWS_REGION: 'ap-southeast-1',
};

let verifyAccessToken: typeof VerifyAccessToken;
let signingKey: KeyLike;
let wrongKey: KeyLike;
let localJwks: JWTVerifyGetKey;

beforeAll(async () => {
  Object.assign(process.env, REQUIRED_ENV);
  ({ verifyAccessToken } = await import('../src/jwt.js'));

  const pair = await generateKeyPair('ES256', { extractable: true });
  signingKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.alg = 'ES256';
  publicJwk.use = 'sig';
  localJwks = createLocalJWKSet({ keys: [publicJwk] });

  const wrongPair = await generateKeyPair('ES256', { extractable: true });
  wrongKey = wrongPair.privateKey;
});

async function sign(key: KeyLike, expirationSeconds?: number): Promise<string> {
  const builder = new SignJWT({ email: 'alice@example.com' })
    .setProtectedHeader({ alg: 'ES256' })
    .setSubject('user-1')
    .setIssuer(ISSUER)
    .setIssuedAt();
  return expirationSeconds !== undefined
    ? builder.setExpirationTime(expirationSeconds).sign(key)
    : builder.setExpirationTime('1h').sign(key);
}

describe('verifyAccessToken', () => {
  it('accepts a validly signed, unexpired token from the configured issuer', async () => {
    const token = await sign(signingKey);

    const result = await verifyAccessToken(token, localJwks);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual({ userId: 'user-1', email: 'alice@example.com' });
    }
  });

  it('rejects an expired token', async () => {
    const expiredAt = Math.floor(Date.now() / 1000) - 60;
    const token = await sign(signingKey, expiredAt);

    const result = await verifyAccessToken(token, localJwks);

    expect(isErr(result)).toBe(true);
  });

  it('rejects a token signed by the wrong key', async () => {
    const token = await sign(wrongKey);

    const result = await verifyAccessToken(token, localJwks);

    expect(isErr(result)).toBe(true);
  });
});
