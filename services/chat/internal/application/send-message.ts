import {
  err,
  forbidden,
  invalid,
  notFound,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { validateAttachment, type Attachment } from '@chat/domain/media.js';
import { createMessageKind } from '@chat/domain/message-kind.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type { Mention } from '@chat/domain/mention.js';
import type { Message } from '@chat/domain/message.js';
import { createPoll, validateQuestion, type Poll } from '@chat/domain/poll.js';
import { MEDIA_LIMITS } from '@chat/contract/api/media.js';
import type { MediaDto } from '@chat/contract/api/message.js';
import type { CreatePollRequest } from '@chat/contract/api/poll.js';
import { refuseAcrossBlock } from './refuse-across-block.js';
import { refuseOutsideFriendship } from './refuse-outside-friendship.js';
import { resolveMentions } from './resolve-mentions.js';
import { publishMessageSent } from './publish-message-sent.js';
import type {
  BlockChecker,
  FriendshipChecker,
  ContentPolicy,
  ConversationRepository,
  EventPublisher,
  MediaUrlSigner,
  MembershipRepository,
  MessageRepository,
  BannedTermSource,
} from './ports.js';
import { findPolicyViolation } from './find-banned-term.js';
import { ChatRate, takeRate } from './rate-rules.js';

export interface SendMessageInput {
  readonly conversationId: string;
  readonly senderId: string;
  readonly kind: string;
  readonly body: string;
  readonly clientMsgId: string;
  /** Required when `kind` is not `text` — see `ports.media.verify` below (FR-5.9, D-53). */
  readonly media?: MediaDto;
  /** FR-5.7 — the message this one replies to; checked below before anything is written. */
  readonly replyToMessageId?: string;
  /** FR-5.13 — who `body` @mentions; validated by `resolveMentions` before anything is written. */
  readonly mentions?: readonly Mention[];
  /** FR-5.17 — required when `kind` is `poll` (then `body` is the question) and refused for any other kind. */
  readonly poll?: CreatePollRequest;
}

/**
 * `MessageRepository.send` (`application/ports.ts`) is frozen for this
 * ticket and does not grow an `attachment` parameter. This widens the type
 * used *at this call site only*, with a trailing **optional** parameter —
 * assignable both ways with the frozen 6-parameter signature (a caller happy
 * with 6 args can still call something that accepts a 7th; a value that only
 * has 6 can still be handed to something that might supply a 7th, since a
 * JS function silently ignores an argument it never declared) — so nothing
 * outside this file, and nothing in `ports.ts`, needs to change for the
 * store (`adapters/outbound/store/message-repository.ts`, in this ticket's
 * scope) to actually receive the attachment it writes.
 */
interface MessageRepositoryWithMedia extends MessageRepository {
  send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
    attachment?: Attachment | null,
    /** FR-5.7 — same widening, same reason: `MessageRepository.send` stays as it was. */
    replyToId?: string | null,
    /** Forwarding's slot (`forward-message.ts`); a send is first-hand, so it passes `null`. */
    forwardedFromId?: string | null,
    /** FR-5.13 — validated by `resolveMentions`; same widening, same reason. */
    mentions?: readonly Mention[],
    /** FR-5.17 — the validated definition of a `poll`; same widening, same reason. */
    poll?: Poll | null,
  ): Promise<Result<Message, AppError>>;
}

/**
 * FR-3.8: send a message. Idempotent on `(conversationId, clientMsgId)` —
 * that contract lives in `MessageRepository.send`, this use case only picks
 * the arguments. A removed member's send is refused, reading chat's own
 * membership table (AGENTS rule 12).
 *
 * **`events` is optional**: an environment with no topic ARN configured
 * (`entrypoints/http/lambda.ts`) just gets no publish — still correct, since
 * publishing is best-effort by the port's own contract (`ports.ts`).
 *
 * **`sendMessage` must not fail when publishing fails.** The call below runs
 * *after* `messages.send` has already produced `sent`, with its own
 * `.catch` — never inside whatever produced `sent`, and nothing about it can
 * reach the `return`. It is still `await`ed, not fired and forgotten: a
 * Lambda execution environment can freeze the instant this function's
 * promise resolves, and un-awaited work in flight at that moment is not
 * guaranteed to run (AGENTS rule 8 territory) — so "fire and forget" here
 * would make publishing silently unreliable rather than merely best-effort. A
 * message that is in the store but was never published still shows up on the
 * next history read (FR-3.6); a message lost because SNS was briefly
 * unavailable would not be.
 *
 * **Fan-out is no longer on this path (release #5, T1).** `sendMessage` used
 * to `await announceMessage` here directly — parallel across recipients, but
 * still on the critical path, which broke FR-4.4 (sender latency independent
 * of group size, Must) at group sizes near the Lambda timeout. Publishing one
 * event of fixed size, instead of posting to every member's socket inline,
 * is what makes FR-4.4 true rather than aspirational; fan-out is a
 * consumer's job now — `services/realtime`'s `announceMessage` (release #5,
 * T7), moved there from this service's own `announce-message.ts`.
 */
export const sendMessage = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepositoryWithMedia;
    /**
     * Release #6. Optional exactly like `events`: absent everywhere until the
     * media service exists (`adapters/inbound/http/types.ts`'s `ChatDeps`), so
     * an environment without media configured keeps serving `text` messages
     * unchanged rather than failing at module load.
     */
    media?: MediaUrlSigner | undefined;
    events?: EventPublisher | undefined;
    policy?: ContentPolicy | undefined;
    /** D-187 — the admin's terms, checked after the built-in `policy`. Absent: not checked. A failed read lets the send through. */
    bannedTerms?: BannedTermSource | undefined;
    /**
     * D-120. Consulted for a **direct** conversation only; groups are
     * unaffected. Absent fails closed for a direct send (`refuse-across-block.ts`).
     */
    blocks?: BlockChecker | undefined;
    /** D-159. Consulted for a **direct** conversation only. Absent fails closed for a direct send. */
    friends?: FriendshipChecker | undefined;
    /**
     * E06, FR-11.1 (D-148) — per-user send limit. Absent: unlimited. A refusal is
     * `RATE_LIMITED` with `retryAfterSec`, which the client reads to keep the
     * message queued as "retrying" rather than failed.
     */
    limiter?: RateLimiter | undefined;
    clock: Clock;
  },
  input: SendMessageInput,
): Promise<Result<Message, AppError>> => {
  // First, before any read: a flood of refused sends must cost one counter write
  // each, not a membership and a conversation lookup on top of it.
  const limited = await takeRate(ports.limiter, ChatRate.send, input.senderId);
  if (!limited.ok) return limited;

  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));

  const membership = await ports.memberships.find(input.conversationId, input.senderId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const blocked = await refuseAcrossBlock(ports.blocks, conversation.value, input.senderId);
  if (!blocked.ok) return blocked;
  const friends = await refuseOutsideFriendship(ports.friends, conversation.value, input.senderId);
  if (!friends.ok) return friends;

  const kind = createMessageKind(input.kind);
  if (!kind.ok) return kind;

  // Tier 1 of two (D-116), and the order matters: **before** the write, so a
  // rejected message is never stored, never published, and therefore never
  // delivered. The asynchronous consumer retracts what gets past this, but a
  // retraction is repair — by the time it lands the recipient may already have
  // read the thing it is repairing. This is the only point at which that
  // window can be closed rather than shortened.
  //
  // After membership, not before: someone who is not in the conversation
  // should be told that, and not have the content of their message assessed.
  // FR-5.17: a poll's options are text people read too, so each is checked like the question.
  const violation = await findPolicyViolation(ports, [input.body, ...(input.poll?.options ?? [])]);
  if (violation !== null) {
    return err(forbidden(`this message was not sent: it contains a banned term — "${violation}"`));
  }

  // FR-5.2 … FR-5.4, FR-5.9, D-53.
  // `system` never gets here — `createMessageKind` refuses it (D-121) — and is
  // spelled out only so the index below is a media kind by type, not by luck.
  const kindValue = kind.value.value;
  const limit =
    kindValue === 'text' || kindValue === 'system' || kindValue === 'poll'
      ? undefined
      : MEDIA_LIMITS[kindValue];

  // FR-5.17. A poll is its question (`body`) and its definition; any other kind
  // with a `poll` block is a malformed send, refused rather than dropped.
  let body = input.body;
  let poll: Poll | null = null;
  if (kindValue === 'poll') {
    if (input.poll === undefined) return err(invalid('a poll message requires its poll definition'));
    const question = validateQuestion(input.body);
    if (!question.ok) return question;
    body = question.value;
    const created = createPoll(
      {
        options: input.poll.options,
        multiple: input.poll.multiple,
        anonymous: input.poll.anonymous,
        closesAt: input.poll.closesAt === undefined ? undefined : new Date(input.poll.closesAt),
      },
      ports.clock.now(),
    );
    if (!created.ok) return created;
    poll = created.value;
  } else if (input.poll !== undefined) {
    return err(invalid('only a poll message carries a poll definition'));
  }

  // 1. The domain rule, against what the request *claims* — for EVERY kind,
  // `text` included: a text send with a stray `media` block must be refused
  // here, not silently dropped. Cheap, and for a non-text kind it also
  // catches a shape that is wrong regardless of what S3 says (no `media` at
  // all, a body sent alongside one, a content type outside the kind's
  // allow-list) before spending a call on `verify`.
  const claimedOk = validateAttachment(kind.value, body, input.media, limit);
  if (!claimedOk.ok) return claimedOk;

  let attachment: Attachment | null = null;
  if (kind.value.value !== 'text' && kind.value.value !== 'poll') {
    const claimed = input.media;
    if (claimed === undefined) {
      // Unreachable: `validateAttachment` already refused a non-text kind
      // with no `media` above. Narrows `claimed` for TypeScript without a
      // cast — the point of this call is to trust `verify`'s answer, and a
      // cast here would be trusting the request in its place.
      return err(invalid(`a ${kind.value.value} message requires an attachment`));
    }

    if (ports.media === undefined) {
      return err(invalid('media is not configured; this deployment cannot verify an attachment'));
    }

    // 2. `verify` — FR-5.9, D-53. Confirms the object exists and that its key
    // is the caller's own, and returns what S3 actually has.
    const verified = await ports.media.verify(input.senderId, claimed.key);
    if (!verified.ok) return verified;

    // The authoritative check: a client that uploaded within the presign's
    // limits and then claims a different kind is refused here, against the
    // *verified* content type and size — never the request's.
    // What S3 verified is the content type and size; the duration and waveform are
    // the sender's claim (FR-5.14, D-168), checked here against the same limits.
    const verifiedOk = validateAttachment(
      kind.value,
      body,
      {
        ...verified.value,
        ...(claimed.durationMs === undefined ? {} : { durationMs: claimed.durationMs }),
        ...(claimed.peaks === undefined ? {} : { peaks: claimed.peaks }),
      },
      limit,
    );
    if (!verifiedOk.ok) return verifiedOk;

    attachment = {
      key: claimed.key,
      contentType: verified.value.contentType,
      sizeBytes: verified.value.sizeBytes,
      ...(claimed.filename === undefined ? {} : { filename: claimed.filename }),
      ...(claimed.durationMs === undefined ? {} : { durationMs: claimed.durationMs }),
      ...(claimed.posterKey === undefined ? {} : { posterKey: claimed.posterKey }),
      ...(claimed.peaks === undefined ? {} : { peaks: [...claimed.peaks] }),
    };
  }

  // FR-5.7. No foreign key holds this (D-104), so this is the integrity: the
  // target exists, lives in THIS conversation, is something a person said, and
  // was sent after the sender joined (FR-2.3) — otherwise a reply is a way to
  // probe another conversation's ids, or to make a quote of pre-join history.
  // Pre-join and cross-conversation answer the same `invalid`, so a caller
  // cannot tell "exists elsewhere" from "exists before I joined".
  let replyToId: string | null = null;
  if (input.replyToMessageId !== undefined) {
    const target = await ports.messages.findById(input.replyToMessageId);
    if (!target.ok) return target;
    const original = target.value;
    if (original.deletedAt !== null) return err(notFound('message'));
    if (
      original.conversationId !== input.conversationId ||
      original.seq <= membership.value.joinedAtSeq ||
      original.kind.value === 'system'
    ) {
      return err(invalid('cannot reply to that message'));
    }
    replyToId = original.id;
  }

  // FR-5.13. After the block and policy checks, before the write: a mention is
  // a notification for someone, so it must never be stored for a send that
  // would have been refused anyway.
  const mentions = await resolveMentions(ports, {
    conversation: conversation.value,
    kind: kind.value.value,
    senderId: input.senderId,
    body: input.body,
    mentions: input.mentions,
  });
  if (!mentions.ok) return mentions;

  const sent = await ports.messages.send(
    input.conversationId,
    input.senderId,
    kind.value,
    body,
    input.clientMsgId,
    ports.clock.now(),
    attachment,
    replyToId,
    null,
    mentions.value,
    poll,
  );
  if (!sent.ok) return sent;

  await publishMessageSent(ports.events, ports.clock, sent.value);

  return sent;
};
