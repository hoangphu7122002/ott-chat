import { randomBytes } from 'node:crypto';

/**
 * UUID v7 — 48-bit millisecond timestamp, then randomness. Time-sortable, so
 * ids generated later sort later, which keeps b-tree inserts sequential.
 * `client_msg_id` (D-08) and every entity id use this.
 */
export const uuidv7 = (now: number = Date.now()): string => {
  const bytes = randomBytes(16);

  bytes[0] = (now / 2 ** 40) & 0xff;
  bytes[1] = (now / 2 ** 32) & 0xff;
  bytes[2] = (now / 2 ** 24) & 0xff;
  bytes[3] = (now / 2 ** 16) & 0xff;
  bytes[4] = (now / 2 ** 8) & 0xff;
  bytes[5] = now & 0xff;

  bytes[6] = (bytes[6]! & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** The millisecond timestamp a v7 id was generated at. */
export const uuidv7Time = (id: string): number => parseInt(id.replace(/-/g, '').slice(0, 12), 16);
