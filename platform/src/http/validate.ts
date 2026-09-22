import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { z } from 'zod';

/**
 * Validates shape only — is this the JSON the route expects at all. A business
 * rule such as how long a display name may be belongs in the domain, where it can
 * be tested without constructing a request.
 */
export function parseWith<S extends z.ZodTypeAny>(schema: S, input: unknown): Result<z.infer<S>, AppError> {
  const result = schema.safeParse(input);
  return result.success ? ok(result.data) : err(invalid('the request did not match the expected shape'));
}
