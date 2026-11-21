import { createDecipheriv, createECDH, hkdfSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  encryptPayload,
  MAX_PLAINTEXT_BYTES,
  RECORD_SIZE,
} from '@notification/adapters/outbound/push/web-push-encryption.js';

const b64 = (s: string): Buffer => Buffer.from(s, 'base64url');

/** The receiving side, written from RFC 8291 §3.4 independently of the encryptor. */
const decrypt = (body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer): Buffer => {
  const salt = body.subarray(0, 16);
  const recordSize = body.readUInt32BE(16);
  const idLength = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);
  expect(recordSize).toBe(RECORD_SIZE);

  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(
    hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32),
  );
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const padded = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);
  const end = padded.lastIndexOf(2);
  return padded.subarray(0, end);
};

describe('encryptPayload (RFC 8291, aes128gcm)', () => {
  it('reproduces the RFC 8291 §5 test vector byte for byte', () => {
    const plaintext = Buffer.from('When I grow up, I want to be a watermelon');
    const body = encryptPayload(
      plaintext,
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      'BTBZMqHH6r4Tts7J_aSIgg',
      {
        salt: b64('DGv6ra1nlYgDCS1FRnbzlw'),
        ephemeralPrivateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
      },
    );

    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('round-trips through an independent decryptor with fresh keys and salt', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = Buffer.from('0123456789abcdef');
    const plaintext = Buffer.from(JSON.stringify({ title: 'Ada', body: 'xin chào 👋', tag: 'c1' }));

    const one = encryptPayload(
      plaintext,
      ua.getPublicKey().toString('base64url'),
      auth.toString('base64url'),
    );
    const two = encryptPayload(
      plaintext,
      ua.getPublicKey().toString('base64url'),
      auth.toString('base64url'),
    );

    expect(decrypt(one, ua.getPrivateKey(), ua.getPublicKey(), auth).equals(plaintext)).toBe(true);
    expect(one.equals(two)).toBe(false); // new salt and ephemeral key each time
  });

  it('refuses a payload that does not fit one record', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const big = Buffer.alloc(MAX_PLAINTEXT_BYTES + 1, 97);
    expect(() =>
      encryptPayload(big, ua.getPublicKey().toString('base64url'), 'AAAAAAAAAAAAAAAAAAAAAA'),
    ).toThrow();
    const fits = Buffer.alloc(MAX_PLAINTEXT_BYTES, 97);
    const body = encryptPayload(fits, ua.getPublicKey().toString('base64url'), 'AAAAAAAAAAAAAAAAAAAAAA');
    expect(body.length).toBeLessThanOrEqual(RECORD_SIZE);
  });

  it('throws on a public key that is not a point on the curve', () => {
    const notOnCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url');
    expect(() => encryptPayload(Buffer.from('x'), notOnCurve, 'AAAAAAAAAAAAAAAAAAAAAA')).toThrow();
  });
});
