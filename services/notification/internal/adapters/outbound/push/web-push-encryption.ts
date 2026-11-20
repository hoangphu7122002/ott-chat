import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';

/**
 * D-191 — Web Push message encryption, RFC 8291 over RFC 8188 (`Content-Encoding: aes128gcm`), on
 * `node:crypto` only. One record: a push is a single small message, and a record holds 4096 bytes.
 *
 *   ecdh   = ECDH(ephemeral private, browser p256dh)
 *   ikm    = HKDF(salt = auth, ikm = ecdh, info = "WebPush: info\0" || p256dh || ephemeral public, 32)
 *   cek    = HKDF(salt, ikm, "Content-Encoding: aes128gcm\0", 16)
 *   nonce  = HKDF(salt, ikm, "Content-Encoding: nonce\0", 12)
 *   body   = salt(16) || rs(4) || idlen(1) || ephemeral public(65) || AES-128-GCM(cek, nonce, payload || 0x02)
 *
 * Node's `hkdfSync` is extract-then-expand in one call, which is exactly what each line above is.
 */

/** Record size in the header. The plaintext + delimiter + 16-byte tag must fit in it. */
export const RECORD_SIZE = 4096;
/** 1 delimiter byte + 16 tag bytes. */
const OVERHEAD = 17;
/** What fits one record. A message beyond it is refused, not split (a push service caps near 4 KB anyway). */
export const MAX_PLAINTEXT_BYTES = RECORD_SIZE - OVERHEAD - 86; // header: 16 + 4 + 1 + 65

export interface EncryptionOverrides {
  /** Test seam: a fixed salt and ephemeral key pair make the RFC 8291 test vector reproducible. */
  readonly salt?: Buffer;
  readonly ephemeralPrivateKey?: Buffer;
}

/** Throws when the keys are not usable (a `p256dh` that is not on the curve): the caller maps that to `rejected`. */
export const encryptPayload = (
  plaintext: Buffer,
  p256dh: string,
  auth: string,
  overrides: EncryptionOverrides = {},
): Buffer => {
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error('payload too large');
  const uaPublic = Buffer.from(p256dh, 'base64url');
  const authSecret = Buffer.from(auth, 'base64url');

  const ecdh = createECDH('prime256v1');
  if (overrides.ephemeralPrivateKey === undefined) ecdh.generateKeys();
  else ecdh.setPrivateKey(overrides.ephemeralPrivateKey);
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic); // throws on a point that is not on the curve

  const salt = overrides.salt ?? randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // 0x02 marks the last (here: only) record.
  const encrypted = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
  ]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, encrypted, cipher.getAuthTag()]);
};
