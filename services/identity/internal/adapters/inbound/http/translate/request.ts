import { idSchema, parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import { z } from 'zod';

/**
 * Shape only — whether this is the JSON the route expects at all. How long a
 * display name may be is a business rule and lives in the domain, where it can be
 * tested without building a request.
 */
const updateMeBodySchema = z
  .object({
    displayName: z.string().optional(),
    // QA-2: `null` clears; a string is refused. `avatarKey` is the only way to set one.
    avatarUrl: z.null().optional(),
    // D-122: a key from `POST /me/avatar/upload-url`. One way to set the avatar per request.
    avatarKey: z.string().min(1).optional(),
  })
  .refine((body) => body.avatarKey === undefined || body.avatarUrl === undefined, {
    message: 'send avatarKey or avatarUrl, not both',
  });
const avatarUploadUrlBodySchema = z.object({
  contentType: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});
const addContactBodySchema = z.object({ contactId: idSchema });
const searchQuerySchema = z.object({
  q: z.string().default(''),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const parseUpdateMeBody = (
  body: unknown,
): Result<
  {
    displayName?: string | undefined;
    avatarUrl?: null | undefined;
    avatarKey?: string | undefined;
  },
  AppError
> => parseWith(updateMeBodySchema, body);

/** Shape only: which content types and sizes are acceptable is `domain/profile-avatar-key.ts`'s rule. */
export const parseAvatarUploadUrlBody = (
  body: unknown,
): Result<{ contentType: string; sizeBytes: number }, AppError> => parseWith(avatarUploadUrlBodySchema, body);

export const parseAddContactBody = (body: unknown): Result<{ contactId: string }, AppError> =>
  parseWith(addContactBodySchema, body);

const sendFriendRequestBodySchema = z.object({ userId: idSchema });
const friendRequestsQuerySchema = z.object({ direction: z.enum(['incoming', 'outgoing']) });

export const parseSendFriendRequestBody = (body: unknown): Result<{ userId: string }, AppError> =>
  parseWith(sendFriendRequestBodySchema, body);

export const parseFriendRequestsQuery = (
  query: unknown,
): Result<{ direction: 'incoming' | 'outgoing' }, AppError> => parseWith(friendRequestsQuerySchema, query);

export const parseSearchQuery = (query: unknown): Result<{ q: string; limit: number }, AppError> =>
  parseWith(searchQuerySchema, query);
