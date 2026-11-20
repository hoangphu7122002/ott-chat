/**
 * The wire shape of a message. **Defined once and imported** (D-68) — the web
 * client reads this file, and so does the socket poster, so a change here fails
 * to compile on every side at once rather than drifting until someone notices
 * in a browser.
 */

import type { CreatePollRequest, PollDto } from './poll.js';
import type { SystemEventDto, SystemPersonDto } from './system-event.js';

/**
 * `image`/`video`/`document`/`audio` carry a `media` block and no `body` (FR-5.2 …
 * FR-5.4, FR-5.14 — `audio` is the voice message, D-166; an older client that
 * does not know the kind must show a neutral placeholder, never crash). `system` (D-121, release #11) carries a `system` block and no
 * `body`: the server writes it when a group changes, and **no client may send
 * one** — see `SendableMessageKindDto`.
 */
export type MessageKindDto = 'text' | 'image' | 'video' | 'document' | 'audio' | 'poll' | 'system';

/**
 * `poll` (FR-5.17, D-179) carries a `poll` block and its `body` is the question.
 * A client that does not know the kind must show a neutral placeholder.
 */

/** What a client may put in `SendMessageRequest.kind`. `system` is refused with 400 (D-121). */
export type SendableMessageKindDto = Exclude<MessageKindDto, 'system'>;

/**
 * What a client needs to render an attachment without asking a second question.
 *
 * `key` is the S3 object key, never a URL: a viewing URL is CloudFront-signed
 * and expires in 1–2 hours (NFR-8, D-50), so it cannot live in a message row
 * that is read for months. The client exchanges the key for a URL when it
 * actually renders.
 */
export interface MediaDto {
  readonly key: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  /** Original filename, so a document downloads under the name it was sent with (FR-5.4). */
  readonly filename?: string;
  /** Milliseconds: video, and audio (required there, 1..300000 — FR-5.14; a webm file reports `Infinity`, so the recorder's own count travels here). */
  readonly durationMs?: number;
  /**
   * Audio only (FR-5.14, D-166): the waveform, 40..64 integers 0..255, taken
   * at record time so the bubble draws before any audio is fetched.
   */
  readonly peaks?: readonly number[];
  /** Key of the poster frame, generated client-side with `<canvas>` before upload (FR-5.8, D-52). */
  readonly posterKey?: string;
}

/**
 * Reactions on a message, aggregated (FR-5.5).
 *
 * The **code** is carried, never the character: an emoji is a rendering decision,
 * and one frozen into the data cannot be counted by type (FR-6.5). The list of
 * codes is open and lives in the domain — adding one is a deploy, not a
 * migration (D-105).
 *
 * `mine` is what the UI needs to show the caller's own reaction as selected, and
 * it is the one field that differs per reader — which is why it is here rather
 * than derived client-side from a list of user ids the client has no business
 * seeing.
 */
export interface ReactionSummaryDto {
  readonly code: string;
  readonly count: number;
  readonly mine: boolean;
}

/**
 * `PUT /api/v1/conversations/:id/messages/:messageId/reactions` (FR-5.5). The
 * same `code` a `ReactionSummaryDto` carries back. Declared here, once, so the
 * client and the server parser cannot disagree about the field name again.
 */
export interface SetReactionRequest {
  readonly code: string;
}

/**
 * FR-5.7 — what a reply quotes of the message it answers: a **read-time
 * snapshot** resolved by the server in the statement that reads the reply, so a
 * quote renders on first paint whatever page the original is on (the original
 * may be a thousand messages up and not loaded) and through `/sync` and the
 * socket alike. Never stored on the reply: a later retraction of the original
 * shows up the next time the reply is read.
 *
 * Compact on purpose — `preview` is at most 140 characters of a `text` body
 * and `''` for anything else; the client labels a media kind itself ("Ảnh").
 */
export interface ReplyOriginalDto {
  readonly seq: number;
  readonly senderId: string;
  /** Same meaning as `MessageDto.senderDisplayName`. */
  readonly senderDisplayName: string | null;
  readonly kind: MessageKindDto;
  /** First 140 characters of a `text` body; `''` for media, and `''` once retracted. */
  readonly preview: string;
  /** The original was retracted (FR-5.6): show "retracted", never `preview`. */
  readonly retracted: boolean;
  /** Present for an `audio` original that is not retracted (FR-5.14): the length of the voice message, in ms. */
  readonly durationMs?: number;
}

/**
 * The pointer a reply carries. `original` is `null` when the target cannot be
 * shown to **this reader**: it predates their `joinedAtSeq` (FR-2.3, a member
 * must not read pre-join content through a quote), or it is gone. The pointer
 * survives so a client that already holds the original locally can still use
 * it; one that does not renders a neutral "unavailable" quote.
 */
export interface ReplyToDto {
  readonly messageId: string;
  readonly original: ReplyOriginalDto | null;
}

/**
 * FR-5.13 — one @mention: who, and where their `@name` token sits in `body`.
 * `start` and `length` are UTF-16 code units (what `String.prototype.slice`
 * counts). Stored as the sender picked them, never re-derived from the text:
 * a rename after sending must not move or lose the highlight.
 */
export interface MentionDto {
  readonly userId: string;
  readonly start: number;
  readonly length: number;
}

/**
 * FR-5.12 — how long after sending a message may still be edited: fifteen
 * minutes, the figure Messenger uses (docs/reference/feature-gaps.md §3).
 * The server's own value is configuration (`CHAT_EDIT_WINDOW_MINUTES`, D-149)
 * and wins; the client uses this to decide whether to *offer* the action, and
 * is told "can no longer be edited" by the server if the two ever differ.
 */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;

/** FR-5.13 — the most people one message may mention. */
export const MAX_MENTIONS = 20;

export interface MessageDto {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  /**
   * What identity calls `senderId` (T13) — so a group thread can label a run
   * the moment its first page arrives, rather than after a second request for
   * the member list.
   *
   * Resolved by the **same cross-schema read** T10 built for
   * `ConversationDto.lastMessageSenderDisplayName` and `MemberDto.displayName`
   * (`chat/internal/adapters/outbound/store/external-tables.ts`, AGENTS rule 6,
   * D-06), in the statement that reads the message — never a second query and
   * never a call to identity over HTTP.
   *
   * `null` means exactly one thing: **`identity.profiles` holds no row for
   * that id**, which is possible because there are no foreign keys anywhere
   * (D-104). It never means "deleted" and never means "former member" — a
   * soft-deleted profile resolves normally and carries its real name, which is
   * the whole point of the soft delete (AGENTS rule 6, NFR-10): a person who
   * left, or whose account is gone, still sent the messages they sent. A client
   * may draw whatever it likes for `null`; it may not read anything else into it.
   *
   * Kept on a **retracted** message, unlike `body` and `media` below. Those are
   * content the sender withdrew; this is the same fact `senderId` on the line
   * above already carries, only legible — and `listForUser` has named the sender
   * of a retracted last message since T10, so dropping it here would make the
   * conversation list and the thread disagree about one message.
   */
  readonly senderDisplayName: string | null;
  readonly kind: MessageKindDto;
  /** Empty for a media message; the caption, if a caption is ever added. */
  readonly body: string;
  readonly clientMsgId: string;
  readonly seq: number;
  readonly createdAt: string;

  /** Present exactly when `kind` is `image`, `video`, `document` or `audio` (release #6, FR-5.14). */
  readonly media?: MediaDto;

  /**
   * Present exactly when `kind` is `poll` and the message is not retracted
   * (FR-5.17): options, flags and the tally **as this reader sees it** (`mine`).
   * A retracted poll loses it with the question.
   */
  readonly poll?: PollDto;

  /**
   * Present exactly when `kind` is `system` (D-121): what happened to the
   * group. `senderId` is then the same user as `system.actorId`, and `body`
   * is empty. Never unread, never notified, never counted as content.
   */
  readonly system?: SystemEventDto;

  /**
   * QA-5 — present exactly when `system` is: the **current** display name of
   * every user id that event names (the actor, and `userId` / `userIds`),
   * resolved from `identity.profiles` at read time on every path that returns
   * a message — history, `/sync`, search, and the socket push. A removed or
   * departed user still resolves, so a line reads right on first paint,
   * before the member list loads. An id with no profile row is **absent**;
   * the client falls back to members, then to a neutral placeholder. Order
   * is by id and carries no meaning. The event itself never stores names
   * (D-121, FR-1.3).
   */
  readonly systemPeople?: readonly SystemPersonDto[];

  /**
   * Present (and `true`) exactly when this message was created by forwarding
   * another. The original's id is stored (`chat.messages.forwarded_from_id`)
   * but not sent: nobody on the wire has a use for it, and a reader is not
   * entitled to learn the id of a message in a conversation they are not in.
   */
  readonly forwarded?: true;

  /**
   * Omitted entirely when there are none, rather than sent as `[]` (release #7).
   * A message with no reactions is the overwhelmingly common case, and a history
   * page of fifty carries fifty empty arrays otherwise.
   */
  readonly reactions?: readonly ReactionSummaryDto[];

  /**
   * FR-5.6 / FR-7.2 — set when this message has been retracted. **`body` is
   * empty whenever this is present**, and that is done at the boundary rather
   * than left to the client: a client that forgot to check would otherwise
   * render text the sender has asked to withdraw, and there is no reason for
   * the retracted text to leave the server at all.
   *
   * The message itself stays in history, with its `seq`, because removing it
   * would leave a gap a client sorting by `seq` cannot distinguish from a
   * message it failed to receive.
   */
  readonly retractedAt?: string;
  /**
   * FR-5.12 — present when the sender has edited the body, and the time they
   * last did. A *change* to this message, not a new one: `id` and `seq` are the
   * same, so every client replaces the message it already holds, and `/sync`
   * returns it again through `changed_seq` (FR-9.3). Never present on a
   * retracted message — a retraction wins, and the label would describe words
   * that are gone.
   */
  readonly editedAt?: string;
  /**
   * FR-5.13 — present when the sender @mentioned someone (group `text`
   * messages only), in order of position. Dropped on a retracted message, as
   * `body` is.
   */
  readonly mentions?: readonly MentionDto[];
  /** Why, when moderation retracted it (FR-7.2 — "the sender is told why"). Absent when a user retracted their own. */
  readonly retractedReason?: string;

  /**
   * FR-5.7 — present exactly when this message is a reply. Omitted otherwise,
   * like `media`, and dropped on a retracted reply: what a message quoted is
   * content its sender withdrew with it.
   */
  readonly replyTo?: ReplyToDto;
}

export interface MessagePageDto {
  readonly items: readonly MessageDto[];
  readonly nextBeforeSeq: number | null;
}

export interface SendMessageRequest {
  readonly kind: SendableMessageKindDto;
  readonly body: string;
  readonly clientMsgId: string;
  /**
   * Required when `kind` is not `text`. The server verifies the key with
   * `HeadObject` and checks its prefix belongs to the caller before storing it
   * (FR-5.9, D-53) — otherwise a client can reference a key that does not
   * exist, or someone else's.
   */
  readonly media?: MediaDto;
  /**
   * FR-5.7 — the id of the message this one replies to. Must be a live,
   * non-system message **in the same conversation**, sent after the caller
   * joined (FR-2.3); otherwise 400 (404 when no such message exists).
   */
  readonly replyToMessageId?: string;
  /**
   * FR-5.13 — who `body` @mentions. Group `text` only; each must be a current
   * member other than the sender, and each range must lie in `body` and start
   * at an `@` — otherwise 400.
   */
  readonly mentions?: readonly MentionDto[];
  /**
   * FR-5.17 — required when `kind` is `poll` (and refused otherwise). `body` is
   * then the question (1..300 characters).
   */
  readonly poll?: CreatePollRequest;
}

/**
 * `PATCH /api/v1/conversations/:id/messages/:messageId/body` — change the text
 * of a message the caller sent (FR-5.12). Replaces `body` **and** `mentions`
 * whole: omitting `mentions` clears them. Answers 200 with the updated
 * `MessageDto`; 403 when the caller is not the sender or the window has passed;
 * 400 for a non-text, retracted or empty message.
 */
export interface EditMessageRequest {
  readonly body: string;
  readonly mentions?: readonly MentionDto[];
}

/**
 * `PUT /api/v1/conversations/:id/messages/:messageId/reactions` — set the
 * caller's own reaction (FR-5.5). **Defined here and imported by both sides**
 * (D-68, AGENTS rule 14): this shape was previously written twice, once as a
 * zod schema in the chat service and once as an object literal in the web
 * client, and the two names never matched. Every `PUT …/reactions` sent from
 * a browser between release #7 and now answered 400 — the read path was
 * correct, so reactions already in the database rendered and nobody noticed
 * (T9; `docs/ops/servant-findings.md` F-16, a value correct at both ends with
 * nothing carrying it across).
 *
 * The field is **`code`**, not `reaction`, so that the name a client writes is
 * the name it reads back in `ReactionSummaryDto.code`. It is the same noun the
 * domain uses (`ReactionCode`), and the asymmetry of writing one word and
 * reading another was itself what made the mismatch easy to miss.
 *
 * Typed `string` on purpose, not a union of the six known codes: which codes
 * exist is a business rule, it lives in `internal/domain/reaction-code.ts`,
 * and it is deliberately open (D-105) — adding `care` must stay a one-line
 * change in one file rather than a change to the wire contract. The boundary
 * checks the shape; the domain checks the vocabulary.
 */
export interface SetReactionRequest {
  readonly code: string;
}

/**
 * `POST /api/v1/conversations/:id/messages/:messageId/forward` — copy a message
 * into another conversation the caller is also in. `clientMsgId` is the new
 * message's, so a retried forward is idempotent exactly like a send (FR-3.8).
 * Answers 201 with the new `MessageDto`, as `POST …/messages` does.
 */
export interface ForwardMessageRequest {
  readonly targetConversationId: string;
  readonly clientMsgId: string;
}

/**
 * `GET /api/v1/conversations/:id/pin` — the message pinned in this conversation,
 * or `null`. `null` also when the pinned message was retracted since: a pin
 * must not keep showing what its sender withdrew.
 */
export interface PinnedMessageDto {
  readonly message: MessageDto | null;
}

/**
 * `PUT /api/v1/conversations/:id/pin` — pin one message, replacing any other.
 * Any current member may. `DELETE` on the same path unpins.
 */
export interface PinMessageRequest {
  readonly messageId: string;
}

/**
 * E06, FR-11.1 (D-148) — what `POST …/messages`, `…/forward`, `PUT …/reactions`,
 * `POST /conversations` (a group) and `GET …/messages/search` answer when the
 * caller is over their per-user limit: **429**, a `Retry-After: <seconds>` header,
 * and the platform's ordinary error envelope with `code: 'RATE_LIMITED'`.
 *
 * Nothing about the request was stored. Resending the **same** `clientMsgId` after
 * `detail.retryAfterSec` is safe and is what the client does (FR-3.8), so a message
 * is delayed by a limit, never lost to one. API Gateway's own throttle answers the
 * same status with `{ "message": "Too Many Requests" }` and no `Retry-After` — the
 * client treats both as "slow down", using a short default when no delay is given.
 */
export interface RateLimitedErrorBody {
  readonly error: {
    readonly code: 'RATE_LIMITED';
    readonly message: string;
    readonly detail: { readonly retryAfterSec: number };
  };
}
