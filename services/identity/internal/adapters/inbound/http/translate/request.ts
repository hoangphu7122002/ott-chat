import { idSchema, parseWith } from '@ott/platform/http';
import { ok, type AppError, type Result } from '@ott/kernel';
import {
  ADMIN_ACCOUNT_PAGE_DEFAULT,
  ADMIN_ACCOUNT_PAGE_MAX,
  ADMIN_REASON_MAX_LENGTH,
} from '@identity/domain/admin-account.js';
import { DELETION_REASON_MAX_LENGTH } from '@identity/domain/account-deletion.js';
import { SUGGESTION_LIMIT_DEFAULT, SUGGESTION_LIMIT_MAX } from '@identity/domain/friend-suggestion.js';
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
    // D-167: the same two fields for the cover. `null` removes it; a key from `POST /me/cover/upload-url` sets it.
    coverUrl: z.null().optional(),
    coverKey: z.string().min(1).optional(),
    // D-173: the two privacy toggles.
    showReadReceipts: z.boolean().optional(),
    showLastSeen: z.boolean().optional(),
  })
  .refine((body) => body.avatarKey === undefined || body.avatarUrl === undefined, {
    message: 'send avatarKey or avatarUrl, not both',
  })
  .refine((body) => body.coverKey === undefined || body.coverUrl === undefined, {
    message: 'send coverKey or coverUrl, not both',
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
    coverUrl?: null | undefined;
    coverKey?: string | undefined;
    showReadReceipts?: boolean | undefined;
    showLastSeen?: boolean | undefined;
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

const suggestionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(SUGGESTION_LIMIT_MAX).default(SUGGESTION_LIMIT_DEFAULT),
});

/** D-160. `limit` 1..50, default 20: past the cap is refused (400), not clamped. */
export const parseSuggestionsQuery = (query: unknown): Result<{ limit: number }, AppError> =>
  parseWith(suggestionsQuerySchema, query);

const adminUsersQuerySchema = z.object({
  q: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(ADMIN_ACCOUNT_PAGE_MAX).default(ADMIN_ACCOUNT_PAGE_DEFAULT),
  cursor: z.string().min(1).optional(),
});
const adminLockBodySchema = z
  .object({ reason: z.string().trim().max(ADMIN_REASON_MAX_LENGTH).optional() })
  .optional();

/** D-126. An empty `q` is no filter; `cursor` is opaque and checked by the store. */
export const parseAdminUsersQuery = (
  query: unknown,
): Result<{ q: string | null; limit: number; cursor: string | null }, AppError> => {
  const parsed = parseWith(adminUsersQuerySchema, query);
  if (!parsed.ok) return parsed;
  const { q, limit, cursor } = parsed.value;
  return ok({ q: q === undefined || q.length === 0 ? null : q, limit, cursor: cursor ?? null });
};

const reasonSchema = z.string().trim().max(DELETION_REASON_MAX_LENGTH).optional();
const deleteMyAccountBodySchema = z.object({ confirmEmail: z.string(), reason: reasonSchema });
const adminDeleteBodySchema = z.object({ reason: reasonSchema }).optional();

/** FR-1.10. Shape only: whether `confirmEmail` is the account's is `confirmEmailMatches`'s rule. */
export const parseDeleteMyAccountBody = (
  body: unknown,
): Result<{ confirmEmail: string; reason: string | null }, AppError> => {
  const parsed = parseWith(deleteMyAccountBodySchema, body);
  if (!parsed.ok) return parsed;
  const { confirmEmail, reason } = parsed.value;
  return ok({ confirmEmail, reason: reason === undefined || reason.length === 0 ? null : reason });
};

/** FR-1.11. An absent body or an empty reason is no reason (`null`). */
export const parseAdminDeleteBody = (body: unknown): Result<{ reason: string | null }, AppError> => {
  const parsed = parseWith(adminDeleteBodySchema, body);
  if (!parsed.ok) return parsed;
  const reason = parsed.value?.reason;
  return ok({ reason: reason === undefined || reason.length === 0 ? null : reason });
};

const adminGrantBodySchema = z.object({ email: z.string(), role: z.string().optional() });

/**
 * D-154, D-161. Shape only: whether `email` is an address is `createEmail`'s
 * rule, and whether `role` names one is `parseRole`'s, both in the use case layer.
 */
export const parseAdminGrantBody = (
  body: unknown,
): Result<{ email: string; role?: string | undefined }, AppError> => parseWith(adminGrantBodySchema, body);

/** An absent body or an empty reason is no reason (`null`). */
export const parseAdminLockBody = (body: unknown): Result<{ reason: string | null }, AppError> => {
  const parsed = parseWith(adminLockBodySchema, body);
  if (!parsed.ok) return parsed;
  const reason = parsed.value?.reason;
  return ok({ reason: reason === undefined || reason.length === 0 ? null : reason });
};

const adminSetRolesBodySchema = z.object({ roles: z.array(z.string()).max(20) });

/** D-161. Shape only: which names are roles, and which the caller may set, is the use case's. */
export const parseAdminSetRolesBody = (body: unknown): Result<{ roles: string[] }, AppError> =>
  parseWith(adminSetRolesBodySchema, body);

const roleAuditQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().min(1).optional(),
});

/** D-161. `limit`'s range is the use case's; `cursor` is opaque and checked by the store. */
export const parseRoleAuditQuery = (
  query: unknown,
): Result<{ limit: number | null; cursor: string | null }, AppError> => {
  const parsed = parseWith(roleAuditQuerySchema, query);
  if (!parsed.ok) return parsed;
  return ok({ limit: parsed.value.limit ?? null, cursor: parsed.value.cursor ?? null });
};
