import { parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import { z } from 'zod';
import type { UpdateGroupRequest } from '@chat/contract/api/conversation.js';
import type { MediaDto, SetReactionRequest } from '@chat/contract/api/message.js';

/**
 * Shape only — is this the JSON the route expects at all. How long a group
 * name may be, or whether a message kind is valid, is a business rule and
 * lives in `domain/`, where T0 put it and where it can be tested without
 * building a request.
 */
const createConversationBodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('direct'), userId: z.string().min(1) }),
  z.object({
    kind: z.literal('group'),
    name: z.string(),
    memberIds: z.array(z.string().min(1)),
  }),
]);

const updateGroupBodySchema = z
  .object({ name: z.string().optional(), avatarUrl: z.string().nullable().optional() })
  .refine((body) => body.name !== undefined || body.avatarUrl !== undefined);

const addMemberBodySchema = z.object({ userId: z.string().min(1) });

const transferOwnershipBodySchema = z.object({ userId: z.string().min(1) });

const messageKindSchema = z.enum(['text', 'image', 'video', 'document']);

/**
 * Shape only, same split as `messageKindSchema` above — whether a `media`
 * block belongs on this `kind`, whether its content type suits the kind, and
 * whether its size is within limit are business rules and already live in
 * `domain/media.ts` and `sendMessage` (FR-5.9, D-53). Optional here because a
 * `text` message never carries one; a `text` message that does is refused by
 * `validateAttachment`, not here.
 */
const mediaBodySchema = z
  .object({
    key: z.string().min(1),
    contentType: z.string().min(1),
    sizeBytes: z.number(),
    filename: z.string().optional(),
    durationMs: z.number().optional(),
    posterKey: z.string().optional(),
  })
  // `exactOptionalPropertyTypes` (`tsconfig.base.json`) distinguishes "key
  // absent" from "key present, value undefined" — and zod's `.optional()`
  // always produces the latter's type. Rebuilt here with a conditional
  // spread per optional field so a caller who omitted `filename` gets a
  // `MediaDto` with no `filename` key at all, not one set to `undefined`,
  // matching how `message-dto.ts` builds the same shape on the way out.
  .transform((value): MediaDto => ({
    key: value.key,
    contentType: value.contentType,
    sizeBytes: value.sizeBytes,
    ...(value.filename === undefined ? {} : { filename: value.filename }),
    ...(value.durationMs === undefined ? {} : { durationMs: value.durationMs }),
    ...(value.posterKey === undefined ? {} : { posterKey: value.posterKey }),
  }));

const sendMessageBodySchema = z.object({
  kind: messageKindSchema,
  body: z.string(),
  clientMsgId: z.string().min(1),
  media: mediaBodySchema.optional(),
});

const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 100;

/**
 * Shape only, same split as `sendMessageBodySchema` — whether `code` is a
 * non-empty string. Whether it is one of the codes `domain/reaction-code.ts`
 * knows about is a business rule, checked there by `set-reaction.ts`, not
 * repeated here.
 */
const setReactionBodySchema = z.object({ code: z.string().min(1) });

const historyQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_HISTORY_LIMIT).default(DEFAULT_HISTORY_LIMIT),
});

export type CreateConversationBody = z.infer<typeof createConversationBodySchema>;
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;

export const parseCreateConversationBody = (body: unknown): Result<CreateConversationBody, AppError> =>
  parseWith(createConversationBodySchema, body);

export const parseUpdateGroupBody = (body: unknown): Result<UpdateGroupRequest, AppError> =>
  parseWith(updateGroupBodySchema, body);

export const parseAddMemberBody = (body: unknown): Result<{ userId: string }, AppError> =>
  parseWith(addMemberBodySchema, body);

export const parseTransferOwnershipBody = (body: unknown): Result<{ userId: string }, AppError> =>
  parseWith(transferOwnershipBodySchema, body);

export const parseSendMessageBody = (body: unknown): Result<SendMessageBody, AppError> =>
  parseWith(sendMessageBodySchema, body);

export const parseHistoryQuery = (query: unknown): Result<HistoryQuery, AppError> =>
  parseWith(historyQuerySchema, query);

export const parseSetReactionBody = (body: unknown): Result<SetReactionRequest, AppError> =>
  parseWith(setReactionBodySchema, body);
