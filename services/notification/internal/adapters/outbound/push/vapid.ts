import { createPrivateKey, sign, type KeyObject } from 'node:crypto';

/**
 * D-191 — VAPID (RFC 8292): the server identifies itself to a push service with an ES256 JWT, and
 * the browser's subscription was created against the matching public key (`applicationServerKey`).
 * Hand-rolled on `node:crypto`: it is one signature and one header. The `web-push` package is a
 * pure-JS alternative (~100 KB bundled with its `asn1.js`, `http_ece` and `jws` dependencies); not
 * adding it keeps the notification bundle where FCM left it and removes a dependency to vet
 * (`docs/design/supply-chain.md`).
 *
 * Key format is the one `scripts/gen-vapid.sh` prints and the web-push ecosystem uses: the public
 * key is the 65-byte uncompressed P-256 point, the private key the 32-byte scalar, both base64url
 * without padding.
 */

export interface VapidKeys {
  /** The public key as configured (base64url), sent verbatim as `k=`. */
  readonly publicKey: string;
  readonly privateKey: KeyObject;
}

const base64url = (input: Buffer | string): string => Buffer.from(input).toString('base64url');
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** `null` when the pair is not a usable P-256 key pair. Never throws and never echoes the key. */
export const parseVapidKeys = (publicKey: string, privateKey: string): VapidKeys | null => {
  try {
    const pub = publicKey.trim();
    const priv = privateKey.trim();
    if (!BASE64URL.test(pub) || !BASE64URL.test(priv)) return null;
    const point = Buffer.from(pub, 'base64url');
    const scalar = Buffer.from(priv, 'base64url');
    if (point.length !== 65 || point[0] !== 0x04 || scalar.length !== 32) return null;
    const key = createPrivateKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: base64url(point.subarray(1, 33)),
        y: base64url(point.subarray(33, 65)),
        d: base64url(scalar),
      },
      format: 'jwk',
    });
    return { publicKey: pub, privateKey: key };
  } catch {
    return null;
  }
};

/** A push service accepts a JWT valid for at most 24 hours; 12 leaves room for clock skew. */
export const VAPID_LIFETIME_SEC = 12 * 3600;

/** `mailto:` or `https:` — what RFC 8292 asks of `sub`, and what Apple's service checks. */
export const isValidVapidSubject = (subject: string): boolean =>
  /^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject);

/** The `Authorization` header value for a push to `endpoint` (RFC 8292 §3, the `vapid` scheme). */
export const vapidAuthorization = (
  keys: VapidKeys,
  endpoint: string,
  subject: string,
  nowMs: number,
): string => {
  const audience = new URL(endpoint).origin;
  const header = base64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = base64url(
    JSON.stringify({ aud: audience, exp: Math.floor(nowMs / 1000) + VAPID_LIFETIME_SEC, sub: subject }),
  );
  const signingInput = `${header}.${claims}`;
  // JWS wants r||s (IEEE P1363), not the ASN.1 DER `sign` returns by default.
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: keys.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${signingInput}.${base64url(signature)}, k=${keys.publicKey}`;
};
