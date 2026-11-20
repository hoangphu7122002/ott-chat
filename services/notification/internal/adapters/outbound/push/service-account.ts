import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { z } from 'zod';

/**
 * D-189 — the Google service-account key FCM's HTTP v1 API is called with, and the OAuth2
 * JWT-bearer grant that turns it into an access token (RFC 7523, Google's "service account
 * without client library" flow). Hand-rolled on `node:crypto` rather than `firebase-admin` /
 * `google-auth-library`: those pull in ~30 MB of dependencies for what is one signature and
 * one POST, against a bundle that is ~120 KB with no `node_modules` shipped (AGENTS rule 8).
 */

const serviceAccountSchema = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

export interface ServiceAccount {
  readonly projectId: string;
  readonly clientEmail: string;
  readonly privateKey: KeyObject;
}

/** `null` when the text is not a usable service-account key. Never throws and never echoes the text. */
export const parseServiceAccount = (json: string): ServiceAccount | null => {
  try {
    const parsed = serviceAccountSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return null;
    return {
      projectId: parsed.data.project_id,
      clientEmail: parsed.data.client_email,
      privateKey: createPrivateKey(parsed.data.private_key),
    };
  } catch {
    return null;
  }
};

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
/** Google's maximum for an assertion; the access token it buys lasts one hour. */
const ASSERTION_LIFETIME_SEC = 3600;

const base64url = (input: Buffer | string): string => Buffer.from(input).toString('base64url');

/** The signed `RS256` assertion to POST to `GOOGLE_TOKEN_URL`. */
export const signAssertion = (account: ServiceAccount, nowMs: number): string => {
  const issuedAt = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: account.clientEmail,
      scope: FCM_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + ASSERTION_LIFETIME_SEC,
    }),
  );
  const signingInput = `${header}.${claims}`;
  const signature = sign('RSA-SHA256', Buffer.from(signingInput), account.privateKey);
  return `${signingInput}.${base64url(signature)}`;
};
