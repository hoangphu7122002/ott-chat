import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { UserActivityCursor } from '@analytics/application/ports.js';

/** The wire form of a keyset position: opaque base64 of `{ m, u }` JSON. Callers never build one. */
export function encodeUserCursor(cursor: UserActivityCursor): string {
  return Buffer.from(JSON.stringify({ m: cursor.messagesSent, u: cursor.userId }), 'utf8').toString(
    'base64url',
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeUserCursor(raw: string): Result<UserActivityCursor, AppError> {
  const bad = err(invalid('`cursor` is not valid'));
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return bad;
    const { m, u } = parsed as { m?: unknown; u?: unknown };
    if (typeof m !== 'number' || !Number.isInteger(m) || m < 0) return bad;
    if (typeof u !== 'string' || !UUID.test(u)) return bad;
    return ok({ messagesSent: m, userId: u });
  } catch {
    return bad;
  }
}
