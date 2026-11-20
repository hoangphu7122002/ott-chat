import type { MediaDto, MessageDto, ReactionSummaryDto } from '@chat/contract/api/message.js';
import type { PollDto } from '@chat/contract/api/poll.js';
import { emptyPollDto } from '@chat/application/poll-view.js';
import type { Attachment } from '@chat/domain/media.js';
import type { Message } from '@chat/domain/message.js';

/**
 * `Attachment` (domain) → `MediaDto` (wire). Same fields; the optional ones
 * (`filename`, `durationMs`, `posterKey`) are carried through exactly as
 * present, never defaulted — a document's missing `filename` stays missing,
 * not `''`.
 */
const toMediaDto = (attachment: Attachment): MediaDto => ({
  key: attachment.key,
  contentType: attachment.contentType,
  sizeBytes: attachment.sizeBytes,
  ...(attachment.filename === undefined ? {} : { filename: attachment.filename }),
  ...(attachment.durationMs === undefined ? {} : { durationMs: attachment.durationMs }),
  ...(attachment.posterKey === undefined ? {} : { posterKey: attachment.posterKey }),
  ...(attachment.peaks === undefined ? {} : { peaks: attachment.peaks }),
});

/**
 * Domain message → the wire shape, in a module **both** adapters may import.
 *
 * It started under `adapters/inbound/http/translate/`, and the outbound socket
 * poster needed the same mapping — which rule 3 refused, correctly: an outbound
 * adapter importing an inbound one is how two adapters quietly become one
 * component. The rule caught it on the first `make ci`.
 *
 * The answer is not to duplicate the mapping (two shapes for one message is the
 * exact thing T0's contract exists to prevent) but to move it somewhere neither
 * adapter owns. `adapters/translate/` is that place: it is under `adapters/`
 * because translation is an adapter concern, and under neither `inbound/` nor
 * `outbound/` because it belongs to both.
 *
 * T1b: `reactions` is a second, optional parameter rather than a field read
 * off `message` — the domain `Message` carries no reactions (they are a
 * separate aggregate, `ReactionRepository.summarise`), and every existing
 * single-argument caller must keep compiling unchanged.
 *
 * Omitted from the wire shape entirely when absent or empty — never `[]`
 * (`contract/api/message.ts` says why: fifty history rows would otherwise
 * carry fifty empty arrays for the common case of no reactions at all).
 */
export const toMessageDto = (
  message: Message,
  reactions?: readonly ReactionSummaryDto[],
  /** FR-5.17 — the poll as the reader sees it; absent, a poll shows its options with no votes. */
  pollView?: PollDto,
): MessageDto => {
  // A retracted message carries neither body nor media (FR-5.6, FR-7.2, D-116):
  // the same argument that empties `body` below applies to the attachment,
  // only more so — a retraction that removes the words and leaves the image
  // has not retracted anything. Checked once, here, rather than trusted to
  // every reader of `retractedAt`.
  const media =
    message.retractedAt === null && message.attachment !== undefined && message.attachment !== null
      ? toMediaDto(message.attachment)
      : undefined;

  return {
    id: message.id,
    conversationId: message.conversationId,
    senderId: message.senderId,
    // T13. Deliberately **outside** the retraction block below: `body` and
    // `media` are dropped there because they are what the sender withdrew,
    // and a name is not content — it is the same fact `senderId` on the line
    // above already carries, only legible. Dropping it would also split the
    // thread from the conversation list, which has named the sender of a
    // retracted last message since T10 (`listForUser` nulls `body`, never the
    // name). `?? null` because the field is optional on the domain `Message`
    // and required on the wire: a loader that could not resolve a name and one
    // whose sender has no profile row are the same answer to a client.
    senderDisplayName: message.senderDisplayName ?? null,
    // The domain wraps the value (`MessageKind` is `{ value }`, so it cannot be
    // confused with any other string); the wire carries the value itself, spelled
    // literally in `contract/` because contract must not import domain.
    kind: message.kind.value,
    body: message.body,
    clientMsgId: message.clientMsgId,
    seq: message.seq,
    createdAt: message.createdAt.toISOString(),

    // Omitted entirely when there is no attachment — the way `reactions` is
    // omitted rather than sent empty — so a history page of fifty text
    // messages does not carry fifty `media: null`.
    ...(media === undefined ? {} : { media }),

    // FR-5.17. Present exactly on a live poll; a retracted one loses it with its question,
    // for the reason `body` and `media` do (the sender withdrew them).
    ...(message.poll === undefined || message.poll === null || message.retractedAt !== null
      ? {}
      : { poll: pollView ?? emptyPollDto(message.poll) }),

    // D-121. Present exactly on a `system` message; omitted otherwise, like
    // `media`. The domain `SystemEvent` and the wire `SystemEventDto` are the
    // same shape, so this is a pass-through, checked by the compiler.
    ...(message.system === undefined || message.system === null
      ? {}
      : { system: message.system, systemPeople: message.systemPeople ?? [] }),

    // Chat extras. Only the fact, never the original's id (`MessageDto.forwarded`).
    ...(message.forwardedFromId === undefined || message.forwardedFromId === null
      ? {}
      : { forwarded: true as const }),

    // Same omission rule as `media` above, and for the same reason.
    ...(reactions === undefined || reactions.length === 0 ? {} : { reactions }),

    // FR-5.6 / FR-7.2. The body is dropped here, at the one place every message
    // becomes a wire shape, rather than left to each caller to remember: a
    // retracted body has no reason to leave the server, and "the client will
    // check `retractedAt`" is a rule that holds until one client does not.
    // FR-5.7. What a reply quoted is content, so it goes with a retraction.
    ...(message.replyTo === undefined || message.replyTo === null || message.retractedAt !== null
      ? {}
      : { replyTo: message.replyTo }),

    // FR-5.12 / FR-5.13. Both describe the body, so both go with it when a
    // message is retracted: an "(edited)" label or a highlighted name on words that
    // are gone would say something about content nobody may read.
    ...(message.retractedAt !== null || message.editedAt === undefined || message.editedAt === null
      ? {}
      : { editedAt: message.editedAt.toISOString() }),
    ...(message.retractedAt !== null || message.mentions === undefined || message.mentions.length === 0
      ? {}
      : { mentions: message.mentions }),

    ...(message.retractedAt === null
      ? {}
      : {
          body: '',
          retractedAt: message.retractedAt.toISOString(),
          ...(message.retractedReason === null ? {} : { retractedReason: message.retractedReason }),
        }),
  };
};
