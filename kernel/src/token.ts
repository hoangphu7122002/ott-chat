/**
 * An unguessable URL-safe token (D-175, D-176) — what a friend QR and a group
 * invite link carry. `byteLength` bytes from the CSPRNG, base64url without
 * padding: 24 bytes is 192 bits, 32 characters, short enough for a small QR.
 *
 * Web Crypto, for the same reason `uuidv7` uses it: `kernel` is imported by
 * the web client as well as by every service, and `node:crypto` is not
 * available in a browser bundle.
 */
export const MIN_TOKEN_BYTES = 16; // 128 bits: the floor, below which a token is guessable at scale
export const DEFAULT_TOKEN_BYTES = 24;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export const randomUrlToken = (byteLength: number = DEFAULT_TOKEN_BYTES): string => {
  if (!Number.isInteger(byteLength) || byteLength < MIN_TOKEN_BYTES) {
    throw new RangeError(`a token needs at least ${MIN_TOKEN_BYTES} random bytes (128 bits)`);
  }
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);

  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += ALPHABET[a >> 2]!;
    out += ALPHABET[((a & 0x03) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += ALPHABET[((b & 0x0f) << 2) | ((c ?? 0) >> 6)]!;
    if (c !== undefined) out += ALPHABET[c & 0x3f]!;
  }
  return out;
};

/**
 * Shape only: could this string be a token we issued? 22 to 64 URL-safe
 * characters. A request whose token fails this is answered exactly as one whose
 * token does not exist, so the shape check can never be told apart from a miss.
 */
export const looksLikeUrlToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{22,64}$/.test(value);
