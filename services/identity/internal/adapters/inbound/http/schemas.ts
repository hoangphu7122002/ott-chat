import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { z } from 'zod';

/**
 * `zod` validates shape only — is this the JSON the route expects at all —
 * never the business rule (a display name's length lives in
 * `domain/display-name.ts`, and stays there). See the ticket: "at this
 * boundary, never deeper".
 */
const updateMeBodySchema = z.object({ displayName: z.string() });
const addContactBodySchema = z.object({ contactId: z.string().min(1) });
const searchQuerySchema = z.object({
  q: z.string().default(''),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

function parse<T>(
  schema: { safeParse: (input: unknown) => z.SafeParseReturnType<unknown, T> },
  input: unknown,
): Result<T, AppError> {
  const result = schema.safeParse(input);
  return result.success ? ok(result.data) : err(invalid('the request did not match the expected shape'));
}

export const parseUpdateMeBody = (body: unknown): Result<{ displayName: string }, AppError> =>
  parse(updateMeBodySchema, body);

export const parseAddContactBody = (body: unknown): Result<{ contactId: string }, AppError> =>
  parse(addContactBodySchema, body);

export const parseSearchQuery = (query: unknown): Result<{ q: string; limit: number }, AppError> =>
  parse(searchQuerySchema, query);
