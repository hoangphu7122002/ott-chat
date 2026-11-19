/**
 * 1-1 voice and video calls (FR-14, D-153).
 *
 * Media goes peer to peer (WebRTC); this file is only what travels **between
 * the two browsers through chat's socket**, and what the two HTTP routes
 * answer. The server relays a signal, it never reads one: an SDP is opaque
 * text here, and nothing in chat stores it.
 */

export const CALL_MEDIA = ['voice', 'video'] as const;
export type CallMediaDto = (typeof CALL_MEDIA)[number];
export const isCallMedia = (value: unknown): value is CallMediaDto =>
  typeof value === 'string' && (CALL_MEDIA as readonly string[]).includes(value);

/**
 * How a call ended, as the call log says it (FR-14.2). `completed` means it was
 * answered, whatever its length; `missed` covers no answer, a cancel, a busy
 * callee and an offline one; `declined` is the callee saying no.
 */
export const CALL_OUTCOMES = ['completed', 'missed', 'declined'] as const;
export type CallOutcomeDto = (typeof CALL_OUTCOMES)[number];
export const isCallOutcome = (value: unknown): value is CallOutcomeDto =>
  typeof value === 'string' && (CALL_OUTCOMES as readonly string[]).includes(value);

/** A trickled ICE candidate, as the browser's `RTCIceCandidateInit` — and nothing wider. */
export interface IceCandidateDto {
  readonly candidate: string;
  readonly sdpMid?: string | null;
  readonly sdpMLineIndex?: number | null;
  readonly usernameFragment?: string | null;
}

/** Why the server answered an `invite` with `unavailable` instead of ringing anyone. */
export type CallUnavailableReason = 'blocked' | 'offline' | 'rate_limited';

/**
 * One step of a call, discriminated by `kind` and **additive only** (as
 * `SocketFrame` is). The same union goes both ways; the server only ever
 * *originates* `unavailable`, and drops one it receives.
 *
 * | kind | from | meaning |
 * |---|---|---|
 * | `invite` | caller | ring the other person; says voice or video |
 * | `ringing` | callee | "your invite reached a screen" |
 * | `accept` / `decline` | callee | answer; the server also tells the callee's other tabs |
 * | `answered` | server | this device's answer lost: another device of the callee answered first (BUG-008) |
 * | `busy` | callee | already in a call |
 * | `cancel` | caller | gave up before an answer |
 * | `offer` / `answer` / `ice` | either | WebRTC negotiation, sent only after `accept` |
 * | `hangup` | either | the call is over |
 * | `unavailable` | server | not delivered: blocked, offline, or over the invite limit |
 */
export type CallSignalDto =
  | { readonly kind: 'invite'; readonly media: CallMediaDto }
  | { readonly kind: 'ringing' }
  | { readonly kind: 'accept' }
  | { readonly kind: 'decline' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'hangup' }
  | { readonly kind: 'offer'; readonly sdp: string }
  | { readonly kind: 'answer'; readonly sdp: string }
  | { readonly kind: 'ice'; readonly candidate: IceCandidateDto }
  | { readonly kind: 'unavailable'; readonly reason: CallUnavailableReason }
  /**
   * BUG-008 — the server's word, never a client's (dropped if received), sent to **one** connection:
   * the one whose `accept` or `decline` arrived second. Only the first answer of a call is relayed, so
   * the loser is told it is not in the call, in words, instead of negotiating one that will never connect.
   * A client that does not know this kind must ignore it.
   */
  | { readonly kind: 'answered' };

/** Upper bounds the server enforces on what it relays; an SDP for audio+video is a few KB. */
export const CALL_LIMITS = { sdpChars: 16_000, candidateChars: 2_000 } as const;

/**
 * `GET /calls/status` — whether calls are switched on in this environment (D-153, the kill switch).
 * Cheap on purpose (no vendor call, no credential), so the web client can ask it once per session to
 * decide whether to draw the call buttons. **When calls are off the route answers 404 instead**, so a
 * client treats a 404 exactly like `enabled: false`.
 */
export interface CallsStatusDto {
  readonly enabled: boolean;
}

/** One ICE server, as `RTCPeerConnection`'s `iceServers` takes it. */
export interface IceServerDto {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

/** `GET /calls/ice-servers` — STUN always; TURN only when this environment has one configured. */
export interface IceServersDto {
  readonly iceServers: readonly IceServerDto[];
  /** How long the TURN credential in `iceServers` stays valid; `0` when there is none. */
  readonly ttlSec: number;
}

/**
 * `POST /calls/log` — the caller's client writes the call log once, when the call ends
 * (FR-14.2). Idempotent on `callId`: a retry returns 204 and writes nothing.
 */
export interface CallLogRequestDto {
  readonly conversationId: string;
  readonly callId: string;
  readonly media: CallMediaDto;
  readonly outcome: CallOutcomeDto;
  readonly durationSec: number;
}
