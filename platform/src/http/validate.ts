import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { z } from 'zod';

/** An id as every table here stores one — a UUID, any version. */
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An id in a request body. Shape, not existence: a string that is not a UUID
 * cannot name any row, and letting it reach a `uuid` column turns a caller's
 * mistake into a 500 (W-14). Whether the row exists stays the handler's
 * question.
 */
export const idSchema = z.string().regex(UUID_PATTERN, 'not a valid id');

/**
 * Validates shape only — is this the JSON the route expects at all. A business
 * rule such as how long a display name may be belongs in the domain, where it can
 * be tested without constructing a request.
 */
export function parseWith<S extends z.ZodTypeAny>(schema: S, input: unknown): Result<z.infer<S>, AppError> {
  if (containsNul(input)) return err(invalid('the request contains a NUL character'));
  const result = schema.safeParse(input);
  return result.success ? ok(result.data) : err(invalid('the request did not match the expected shape'));
}

/**
 * PostgreSQL `text` cannot hold U+0000 — a string carrying one fails at the
 * INSERT as a 500 (W-14). No field in this API has a use for it, so any
 * request carrying one anywhere is malformed, and saying so here covers every
 * route that parses its input.
 */
function containsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\u0000');
  if (Array.isArray(value)) return value.some(containsNul);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(([key, inner]) => key.includes('\u0000') || containsNul(inner));
  }
  return false;
}

/**
 * A position in the global `seq` space, or any other integer headed for a
 * `bigint` column. Past 2^53 a JS number is no longer the integer the caller
 * wrote, and past 2^63 Postgres refuses it with a 500 — so either is a 400.
 */
export const positionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
