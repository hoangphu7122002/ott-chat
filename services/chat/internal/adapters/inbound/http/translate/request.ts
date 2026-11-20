import { idSchema, parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import { z } from 'zod';
import type { UpdateGroupRequest } from '@chat/contract/api/conversation.js';
import type {
  EditMessageRequest,
  MediaDto,
  MentionDto,
  SetReactionRequest,
} from '@chat/contract/api/message.js';
import { LINK_PREVIEW_URL_MAX_CHARS, type LinkPreviewRequest } from '@chat/contract/api/link-preview.js';
import type { CreatePollRequest, VotePollRequest } from '@chat/contract/api/poll.js';
import type {
  AskAiRequest,
  SummarizeConversationRequest,
  TranslateMessageRequest,
} from '@chat/contract/api/ai.js';

/**
 * Shape only — is this the JSON the route expects at all. How long a group
 * name may be, or whether a message kind is valid, is a business rule and
 * lives in `domain/`, where T0 put it and where it can be tested without
 * building a request.
 */
const createConversationBodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('direct'), userId: idSchema }),
  z.object({
    kind: z.literal('group'),
    name: z.string(),
    memberIds: z.array(idSchema),
  }),
]);

const updateGroupBodySchema = z
  .object({
    name: z.string().optional(),
    // QA-2: `null` clears; a string is refused. `avatarKey` is the only way to set one.
    avatarUrl: z.null().optional(),
    // D-122: a key from `POST /conversations/:id/avatar/upload-url`.
    avatarKey: z.string().min(1).optional(),
  })
  .refine((body) => body.name !== undefined || body.avatarUrl !== undefined || body.avatarKey !== undefined)
  .refine((body) => body.avatarKey === undefined || body.avatarUrl === undefined);

/** Shape only: which content types and sizes are acceptable is `domain/group-avatar-key.ts`'s rule. */
const avatarUploadUrlBodySchema = z.object({
  contentType: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});

const addMemberBodySchema = z.object({ userId: idSchema });

const transferOwnershipBodySchema = z.object({ userId: idSchema });

const messageKindSchema = z.enum(['text', 'image', 'video', 'document', 'audio', 'poll']);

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
    // Shape only: 40..64 integers 0..255 is `domain/media.ts`'s rule (FR-5.14). Capped here
    // so an absurd array is refused before it is walked.
    peaks: z.array(z.number()).max(1024).optional(),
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
    ...(value.peaks === undefined ? {} : { peaks: value.peaks }),
  }));

/**
 * `clientMsgId` is `idSchema` (a uuid), not `.min(1)` — a shape rule, not a
 * business one, which is why it belongs here (T13).
 *
 * `chat.messages.client_msg_id` is `uuid not null` and always has been. The
 * schema accepted any non-empty string, so `"client-1"` passed the boundary,
 * reached Postgres, and came back `22P02 invalid input syntax for type uuid` —
 * which `toAppError` maps to **INTERNAL**. So a caller who sent the wrong kind
 * of string was told the server was broken, and was handed the whole failing
 * INSERT to read while being told it (the defect `f591b59` names: "a 500 never
 * carries the driver's message; malformed input is a 400").
 *
 * Nothing that works today changes: `Composer.tsx` sends `crypto.randomUUID()`,
 * and every `scripts/smoke-*.sh` sends a real uuid. What changes is that a
 * caller who does not gets 400 and a sentence about the shape, instead of 500
 * and a page of SQL.
 *
 * Found while adding `senderDisplayName` (T13): the new `returning` expression
 * made the echoed statement longer, which made a pre-existing failure look like
 * a new one. It reproduces identically with the `returning` clause this release
 * replaced — see the report on T13 for the two-line proof.
 */
/**
 * FR-5.13 — shape only: whole numbers and a uuid. That each range lies in the
 * body and starts at an `@`, and that each person is a live member, are rules
 * (`domain/mention.ts`, `application/resolve-mentions.ts`). The array is capped
 * at a generous bound only so a hostile body cannot make the rule loop long
 * before the domain's own, smaller cap (`MAX_MENTIONS`) refuses it.
 */
const mentionSchema: z.ZodType<MentionDto> = z.object({
  userId: idSchema,
  start: z.number().int(),
  length: z.number().int(),
});
const mentionsSchema = z.array(mentionSchema).max(100);

/**
 * FR-5.17 — shape only. 2..10 options, their length, the close-time window and
 * "a poll needs a question" are `domain/poll.ts`'s rules; the caps here (a few
 * times the domain's) only stop a hostile body being walked.
 */
const pollBodySchema = z
  .object({
    options: z.array(z.string().max(1000)).max(50),
    multiple: z.boolean().optional(),
    anonymous: z.boolean().optional(),
    closesAt: z.string().max(64).optional(),
  })
  // `exactOptionalPropertyTypes`, as for `media`: an omitted field stays absent.
  .transform((value): CreatePollRequest => ({
    options: value.options,
    ...(value.multiple === undefined ? {} : { multiple: value.multiple }),
    ...(value.anonymous === undefined ? {} : { anonymous: value.anonymous }),
    ...(value.closesAt === undefined ? {} : { closesAt: value.closesAt }),
  }));

const sendMessageBodySchema = z.object({
  kind: messageKindSchema,
  body: z.string(),
  clientMsgId: idSchema,
  media: mediaBodySchema.optional(),
  replyToMessageId: idSchema.optional(), // FR-5.7
  mentions: mentionsSchema.optional(), // FR-5.13
  poll: pollBodySchema.optional(), // FR-5.17
});

/** FR-5.17 — a vote is a list of option ids; which ids exist and how many are allowed is the use case's. */
const votePollBodySchema: z.ZodType<VotePollRequest> = z.object({
  optionIds: z.array(z.string().min(1).max(32)).max(50),
});

/** FR-5.16 — shape only; whether the URL may be fetched is `domain/link-preview.ts`'s. */
const linkPreviewBodySchema: z.ZodType<LinkPreviewRequest> = z.object({
  url: z.string().min(1).max(LINK_PREVIEW_URL_MAX_CHARS),
});

/** FR-5.12 — named by the contract type, like `setReactionBodySchema`, so the two cannot drift. */
const editMessageBodySchema = z
  .object({ body: z.string(), mentions: mentionsSchema.optional() })
  // `exactOptionalPropertyTypes`: an omitted `mentions` must stay absent, not become `undefined`.
  .transform((value): EditMessageRequest => ({
    body: value.body,
    ...(value.mentions === undefined ? {} : { mentions: value.mentions }),
  }));

const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 100;

/**
 * Shape only, same split as `sendMessageBodySchema` — whether `code` is a
 * non-empty string. Whether it is one of the codes `domain/reaction-code.ts`
 * knows about is a business rule, checked there by `set-reaction.ts`, not
 * repeated here.
 *
 * **Annotated with the contract type rather than inferred from zod** (D-68,
 * AGENTS rule 14). This schema used to say `reaction` while the web client
 * sent `code`, and both sides compiled and tested green for a whole release
 * because nothing made them agree. Naming `SetReactionRequest` here is what
 * makes them agree: rename the field in `contract/api/message.ts` and this
 * line stops compiling, as does `chatService.real.ts`, which builds the same
 * type. See `docs/ops/servant-findings.md` F-16.
 */
const setReactionBodySchema: z.ZodType<SetReactionRequest> = z.object({ code: z.string().min(1) });

const historyQuerySchema = z.object({
  before: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_HISTORY_LIMIT).default(DEFAULT_HISTORY_LIMIT),
});

export type CreateConversationBody = z.infer<typeof createConversationBodySchema>;
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;

export const parseCreateConversationBody = (body: unknown): Result<CreateConversationBody, AppError> =>
  parseWith(createConversationBodySchema, body);

export const parseUpdateGroupBody = (body: unknown): Result<UpdateGroupRequest, AppError> =>
  parseWith(updateGroupBodySchema, body);

export const parseAvatarUploadUrlBody = (
  body: unknown,
): Result<{ contentType: string; sizeBytes: number }, AppError> => parseWith(avatarUploadUrlBodySchema, body);

export const parseAddMemberBody = (body: unknown): Result<{ userId: string }, AppError> =>
  parseWith(addMemberBodySchema, body);

export const parseTransferOwnershipBody = (body: unknown): Result<{ userId: string }, AppError> =>
  parseWith(transferOwnershipBodySchema, body);

export const parseSendMessageBody = (body: unknown): Result<SendMessageBody, AppError> =>
  parseWith(sendMessageBodySchema, body);

/** Shape only: which decisions exist and whether a rejection owes a reason is `domain/moderation-review.ts`'s. */
const moderationReviewBodySchema = z.object({ decision: z.string(), reason: z.string().optional() });

export const parseModerationReviewBody = (
  body: unknown,
): Result<{ readonly decision: string; readonly reason?: string | undefined }, AppError> =>
  parseWith(moderationReviewBodySchema, body);

/** Shape only: how long a term may be and what folds to what is `domain/banned-term.ts`'s. */
const bannedTermBodySchema = z.object({ term: z.string() });

export const parseBannedTermBody = (body: unknown): Result<{ readonly term: string }, AppError> =>
  parseWith(bannedTermBodySchema, body);

export const parseEditMessageBody = (body: unknown): Result<EditMessageRequest, AppError> =>
  parseWith(editMessageBodySchema, body);

export const parseHistoryQuery = (query: unknown): Result<HistoryQuery, AppError> =>
  parseWith(historyQuerySchema, query);

export const parseVotePollBody = (body: unknown): Result<VotePollRequest, AppError> =>
  parseWith(votePollBodySchema, body);

export const parseLinkPreviewBody = (body: unknown): Result<LinkPreviewRequest, AppError> =>
  parseWith(linkPreviewBodySchema, body);

export const parseSetReactionBody = (body: unknown): Result<SetReactionRequest, AppError> =>
  parseWith(setReactionBodySchema, body);

const targetLangSchema = z.string().trim().min(1);

export type TranslateMessageBody = {
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang: string;
};

export type SummarizeConversationBody = {
  readonly conversationId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly targetLang?: string;
};

export type AskAiBody = {
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang?: string;
};

type AssertKeysMatch<A, B> = [Exclude<keyof A, keyof B>] extends [never]
  ? [Exclude<keyof B, keyof A>] extends [never]
    ? true
    : never
  : never;

type Assert<T extends true> = T;

// Compile-time two-way key and assignability agreement with contract types (D-68, F-16).
export type _TranslateAgreement = Assert<
  AssertKeysMatch<TranslateMessageBody, TranslateMessageRequest> extends true
    ? TranslateMessageRequest extends TranslateMessageBody
      ? true
      : never
    : never
>;

export type _SummarizeAgreement = Assert<
  AssertKeysMatch<SummarizeConversationBody, SummarizeConversationRequest> extends true
    ? SummarizeConversationRequest extends SummarizeConversationBody
      ? true
      : never
    : never
>;

export type _AskAgreement = Assert<
  AssertKeysMatch<AskAiBody, AskAiRequest> extends true
    ? AskAiRequest extends AskAiBody
      ? true
      : never
    : never
>;

const translateMessageBodySchema: z.ZodType<TranslateMessageBody, z.ZodTypeDef, unknown> = z
  .object({
    messageId: idSchema,
    conversationId: idSchema,
    targetLang: targetLangSchema,
  })
  .transform((value): TranslateMessageBody => ({
    messageId: value.messageId,
    conversationId: value.conversationId,
    targetLang: value.targetLang,
  }));

const summarizeConversationBodySchema: z.ZodType<SummarizeConversationBody, z.ZodTypeDef, unknown> = z
  .object({
    conversationId: idSchema,
    fromSeq: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    toSeq: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    targetLang: targetLangSchema.optional(),
  })
  .transform((value): SummarizeConversationBody => ({
    conversationId: value.conversationId,
    fromSeq: value.fromSeq,
    toSeq: value.toSeq,
    ...(value.targetLang === undefined ? {} : { targetLang: value.targetLang }),
  }));

const askAiBodySchema: z.ZodType<AskAiBody, z.ZodTypeDef, unknown> = z
  .object({
    messageId: idSchema,
    conversationId: idSchema,
    targetLang: targetLangSchema.optional(),
  })
  .transform((value): AskAiBody => ({
    messageId: value.messageId,
    conversationId: value.conversationId,
    ...(value.targetLang === undefined ? {} : { targetLang: value.targetLang }),
  }));

export const parseTranslateMessageBody = (body: unknown): Result<TranslateMessageBody, AppError> =>
  parseWith(translateMessageBodySchema, body);

export const parseSummarizeConversationBody = (body: unknown): Result<SummarizeConversationBody, AppError> =>
  parseWith(summarizeConversationBodySchema, body);

export const parseAskAiBody = (body: unknown): Result<AskAiBody, AppError> =>
  parseWith(askAiBodySchema, body);

/**
 * `POST /conversations/:id/invite` (FR-2.12, D-176). Shape only: whether 400 days is too many is the
 * domain's (`createInviteTerms`). An empty body is allowed and means "the defaults".
 */
const createGroupInviteBodySchema = z.object({
  expiresInDays: z.number().nullable().optional(),
  maxUses: z.number().nullable().optional(),
});

export const parseCreateGroupInviteBody = (
  body: unknown,
): Result<z.infer<typeof createGroupInviteBodySchema>, AppError> =>
  parseWith(createGroupInviteBodySchema, body ?? {});
