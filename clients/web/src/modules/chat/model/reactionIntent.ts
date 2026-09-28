import type { ReactionSummaryDto } from '@chat/contract/api/message';
import { removeMyReaction, setMyReaction } from './reactions';

/** The caller's own reaction on one message: a code, or `null` for none. */
export type MyCode = string | null;

/** What to send next: `PUT` the code, or `DELETE` when it is `null`. */
export interface ReactionRequest {
  readonly code: MyCode;
}

/**
 * The caller's reaction to one message while a request for it is in flight
 * (Q-9, Q-10). It exists **only** while a request is in flight: one request
 * per message, never two, and no intent at all at rest.
 *
 * - `confirmed` is what was last *heard from the server*: a response, a
 *   `ReactionFrame`, a history page, a `/sync` item. Never a pre-tap snapshot.
 * - `wanted` is the last tap. The chip always shows it while the request is
 *   in flight, so a tap is never silently dropped (Q-9) and a page or sync
 *   older than the request cannot erase it (Q-10).
 * - `inFlight` is what the request in flight asks for.
 */
export interface ReactionIntent {
  readonly confirmed: readonly ReactionSummaryDto[];
  readonly wanted: MyCode;
  readonly inFlight: MyCode;
}

export function myCode(reactions: readonly ReactionSummaryDto[]): MyCode {
  return reactions.find((reaction) => reaction.mine)?.code ?? null;
}

/** `reactions` with the caller's own reaction set to `code` (or removed, for `null`). */
export function withMine(
  reactions: readonly ReactionSummaryDto[],
  code: MyCode,
): readonly ReactionSummaryDto[] {
  if (myCode(reactions) === code) return reactions;
  return code === null ? removeMyReaction(reactions) : setMyReaction(reactions, code);
}

/** What the chip row shows for a message with an intent: `confirmed`, overlaid with `wanted`. */
export function view(intent: ReactionIntent): readonly ReactionSummaryDto[] {
  return withMine(intent.confirmed, intent.wanted);
}

export interface TapResult {
  readonly intent: ReactionIntent;
  /** The request to start now, or `null` when one is already in flight (the tap is coalesced). */
  readonly send: ReactionRequest | null;
}

/**
 * A tap on `code`. Tapping the code the chip already shows as yours removes
 * it; any other code sets it. `current` is what the store shows for the
 * message and counts as `confirmed` when no intent exists (at rest the store
 * holds only what the server said).
 */
export function tap(
  intent: ReactionIntent | undefined,
  current: readonly ReactionSummaryDto[],
  code: string,
): TapResult {
  const shown = intent ? view(intent) : current;
  const wanted = myCode(shown) === code ? null : code;

  if (intent) return { intent: { ...intent, wanted }, send: null };
  return { intent: { confirmed: current, wanted, inFlight: wanted }, send: { code: wanted } };
}

/**
 * The server said something about this message's reactions (a frame, a page,
 * a sync item). It replaces `confirmed`, and the chip keeps showing `wanted`
 * over it: a page that predates the request in flight cannot erase the tap.
 */
export function confirm(intent: ReactionIntent, reactions: readonly ReactionSummaryDto[]): ReactionIntent {
  return { ...intent, confirmed: reactions };
}

export interface SettleResult {
  /** `undefined` once nothing is in flight any more. */
  readonly intent: ReactionIntent | undefined;
  /** What the store shows for the message now. */
  readonly reactions: readonly ReactionSummaryDto[];
  /** The next request, when taps arrived while this one was in flight. */
  readonly send: ReactionRequest | null;
  /**
   * The call failed, but it may have been applied with only its response
   * lost, and the client cannot read the server's state back. A reaction bumps
   * `changed_seq`, so a sync brings the message back whole.
   */
  readonly resync: boolean;
}

/**
 * The request in flight settled.
 *
 * - `ok`: the server now holds `inFlight`. If the last tap wants something
 *   else, send that (last tap wins); otherwise the intent ends.
 * - failed: revert to `confirmed` (no toast, as before) and ask for a sync.
 */
export function settle(intent: ReactionIntent, ok: boolean): SettleResult {
  if (!ok) return { intent: undefined, reactions: intent.confirmed, send: null, resync: true };

  const confirmed = withMine(intent.confirmed, intent.inFlight);
  if (intent.wanted === intent.inFlight) {
    return { intent: undefined, reactions: confirmed, send: null, resync: false };
  }

  const next: ReactionIntent = { confirmed, wanted: intent.wanted, inFlight: intent.wanted };
  return { intent: next, reactions: view(next), send: { code: intent.wanted }, resync: false };
}
