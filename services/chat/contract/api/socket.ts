import type { CallSignalDto } from './call.js';
import type { MessageDto, ReactionSummaryDto } from './message.js';
import type { PollDto } from './poll.js';

/**
 * What the server pushes over the WebSocket.
 *
 * Every frame carries the **same DTO the HTTP route returns** — never a variant,
 * never a subset. Two shapes for one thing is how a client ends up with two code
 * paths and a bug in whichever is exercised less, and it is why `merge()` on the
 * client can take a socket frame and an HTTP response without knowing which it
 * got.
 *
 * Discriminated by `type`, and **additive only**: release #4 shipped with one
 * frame kind and this file was built discriminated for exactly this moment.
 * Adding a kind must never be a breaking change to an existing one.
 */
export type SocketFrame =
  | MessageFrame
  | ReactionFrame
  | PollFrame
  | ReadFrame
  | DeliveredFrame
  | PresenceFrame
  | TypingFrame
  | CallFrame;

/** A message was sent (FR-3.1). Release #4. */
export interface MessageFrame {
  readonly type: 'message';
  readonly message: MessageDto;
}

/**
 * Someone reacted, or removed a reaction (FR-5.5). Release #7.
 *
 * Carries the message's **whole** reaction summary rather than a delta. A delta
 * is smaller and requires the client to find the message and patch it, which is
 * exactly the shape that produces the duplicate-render bugs `merge()` exists to
 * prevent. At a page of fifty messages the saving is not worth the class of bug.
 */
export interface ReactionFrame {
  readonly type: 'reaction';
  readonly conversationId: string;
  readonly messageId: string;
  readonly reactions: readonly ReactionSummaryDto[];
}

/**
 * A vote was cast, changed or withdrawn, or a poll was closed (FR-5.17, D-179).
 * Like `ReactionFrame`, the poll's **whole** tally — never a delta — computed per
 * recipient, because `mine` is theirs. **Additive**: a client from before this
 * frame ignores an unknown `type`.
 */
export interface PollFrame {
  readonly type: 'poll';
  readonly conversationId: string;
  readonly messageId: string;
  readonly poll: PollDto;
}

/**
 * Someone's read position moved (FR-3.7, FR-9.2). Release #7.
 *
 * A high-water mark, not an event per message: the client sends the highest
 * `seq` it has seen, debounced, and this announces that. One frame per scroll
 * pause rather than one per message is the difference between a read receipt and
 * a write amplifier.
 */
export interface ReadFrame {
  readonly type: 'read';
  readonly conversationId: string;
  readonly userId: string;
  readonly lastReadSeq: number;
}

/**
 * Someone's device acknowledged the messages up to a `seq` (FR-3.7, D-165).
 *
 * The second tick: a high-water mark exactly like `ReadFrame`, carrying the new
 * mark and not a delta. **Additive** — a client from before this frame ignores
 * an unknown `type`. Sent to the other members only (the acknowledging member's
 * own devices have nothing to learn from it), and never across a block in a
 * direct conversation (D-159).
 */
export interface DeliveredFrame {
  readonly type: 'delivered';
  readonly conversationId: string;
  readonly userId: string;
  readonly lastDeliveredSeq: number;
}

/**
 * Someone came online or went offline (FR-3.4). Release #7.
 *
 * ⚠️ Present in the union for completeness, and **it may never be used**. D-10
 * chose presence by *pull* — a 60-second heartbeat, read on demand — because
 * push presence is N×M and FR-3.4 only asks for accuracy within two minutes. If
 * this frame is ever sent, that decision has been reversed, and reversing it
 * needs a `D-nn` saying why.
 */
export interface PresenceFrame {
  readonly type: 'presence';
  readonly userId: string;
  readonly online: boolean;
}

/**
 * Someone is typing (FR-3.5). Release #7, and the lowest priority in it.
 *
 * **Never stored, never on the event bus** (D-11). A typing indicator that
 * survives a restart is a bug, and this is the highest-frequency signal in any
 * chat system — the only one that can inflate the API Gateway bill by itself.
 * Rate-limited to one per three seconds, and disabled in groups of ten or more.
 */
export interface TypingFrame {
  readonly type: 'typing';
  readonly conversationId: string;
  readonly userId: string;
}

/**
 * What the **client** sends *up* the socket. A separate union from
 * `SocketFrame` on purpose: that one is what the server pushes down, and
 * conflating the two is how `PresenceFrame` — declared, deliberately never
 * sent (D-10 chose pull) — would end up travelling in the one direction its
 * own doc comment rules out.
 *
 * Release #7, T5.
 */
export type ClientFrame = HeartbeatFrame | TypingIntentFrame | CallIntentFrame;

/**
 * "I am still here" (FR-3.4, D-10). Sent every 60 seconds while the tab is
 * visible; "online" is a heartbeat within two minutes, decided server-side.
 *
 * It carries nothing. Arriving at all, from a connection `$connect` already
 * authenticated and registered, is the whole signal — the server reads the
 * connection id off the request context and never parses this body. Adding a
 * `userId` here would be a field the server must not trust anyway.
 */
export interface HeartbeatFrame {
  readonly type: 'heartbeat';
}

/**
 * "I am typing in this conversation" (FR-3.5, D-11) — release #7, T6.
 *
 * Distinct from `TypingFrame`, which is what the **server** relays back out.
 * The two carry different fields on purpose: a client says only *where*, and
 * the server adds *who* from the authenticated connection rather than taking
 * the client's word for it. A `userId` on this frame would be a field the
 * server must ignore, which is worse than one that is not there.
 *
 * D-11's four constraints all apply, and three of them are enforced server
 * side because the client is not something to be trusted with a rate limit:
 * at most one per three seconds, never stored, never on the bus, and not at
 * all in groups of ten or more.
 */
export interface TypingIntentFrame {
  readonly type: 'typing';
  readonly conversationId: string;
}

/**
 * A call signal from the other person in a direct conversation (FR-14.1, D-153).
 * What the **server** relays down; `CallIntentFrame` is what a client sends up.
 *
 * **Never stored, never on the bus**, for the reason typing is not (D-11): a
 * signal is only meaningful while both people hold a socket, and an SDP that
 * survived a restart would be a stale offer. `fromUserId` is the authenticated
 * sender, added by the server; the frame a client sends carries no such field.
 */
export interface CallFrame {
  readonly type: 'call';
  readonly conversationId: string;
  readonly callId: string;
  readonly fromUserId: string;
  readonly signal: CallSignalDto;
}

/**
 * "Relay this to the other person in this direct conversation" (FR-14.1, D-153).
 * The client says *where* (`conversationId`) and *which call* (`callId`, a UUID
 * the caller makes up); the server decides *who* from the conversation, after
 * checking membership and blocks.
 */
export interface CallIntentFrame {
  readonly type: 'call';
  readonly conversationId: string;
  readonly callId: string;
  readonly signal: CallSignalDto;
}
