/**
 * UUID v7 — 48-bit millisecond timestamp, then randomness. Time-sortable, so
 * ids generated later sort later, which keeps b-tree inserts sequential.
 * `client_msg_id` (D-08) and every entity id use this.
 *
 * Web Crypto (`globalThis.crypto.getRandomValues`), not `node:crypto` — this
 * module is `kernel`, imported by `clients/web` (via `@ott/kernel`'s barrel,
 * for `ErrorCode`) as well as by every service. `node:crypto` is real for
 * Node but Vite can only externalize it for a browser bundle, which throws
 * the moment the import is evaluated rather than merely at call time (T5:
 * found the instant `make dev` ran the client against the real stack for
 * the first time — mocks never exercised this module boundary). Web Crypto
 * is the one RNG both runtimes actually implement, so kernel stays standard-
 * library-only without picking a runtime.
 */
export const uuidv7 = (now: number = Date.now()): string => {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);

  bytes[0] = (now / 2 ** 40) & 0xff;
  bytes[1] = (now / 2 ** 32) & 0xff;
  bytes[2] = (now / 2 ** 24) & 0xff;
  bytes[3] = (now / 2 ** 16) & 0xff;
  bytes[4] = (now / 2 ** 8) & 0xff;
  bytes[5] = now & 0xff;

  bytes[6] = (bytes[6]! & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant

  // `Buffer#toString('hex')` is Node-only too; a per-byte join is the
  // browser-and-Node way to get here.
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** The millisecond timestamp a v7 id was generated at. */
export const uuidv7Time = (id: string): number => parseInt(id.replace(/-/g, '').slice(0, 12), 16);
