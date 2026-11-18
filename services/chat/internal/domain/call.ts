import { type AppError, type Result, err, invalid, ok } from '@ott/kernel';

/**
 * The domain's copy of `contract/api/call.ts`'s vocabulary (the domain may not
 * import `contract/`, rule 1) — kept identical, so the boundary maps one onto
 * the other with no translation that could drift. A call is two people and a
 * direct conversation; nothing here knows what WebRTC is.
 */
export type CallMedia = 'voice' | 'video';
export type CallOutcome = 'completed' | 'missed' | 'declined';

/** A call lasts at most a day; anything longer is a client that never sent its hangup. */
export const MAX_CALL_SECONDS = 24 * 60 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A call is named by a UUID its caller makes up. The same id is the signalling
 * key between two browsers and the call log's idempotency key
 * (`messages.client_msg_id`), so it must be a UUID and nothing looser.
 */
export const isCallId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export interface CallLog {
  readonly callId: string;
  readonly media: CallMedia;
  readonly outcome: CallOutcome;
  readonly durationSec: number;
}

/**
 * FR-14.2 — what a call log may say. A call that did not complete has no
 * length (it is stored as 0 whatever the client sent), and a completed one has
 * a whole number of seconds within a day.
 */
export const createCallLog = (input: {
  readonly callId: unknown;
  readonly media: CallMedia;
  readonly outcome: CallOutcome;
  readonly durationSec: number;
}): Result<CallLog, AppError> => {
  if (!isCallId(input.callId)) return err(invalid('callId must be a UUID'));
  if (!Number.isFinite(input.durationSec) || input.durationSec < 0 || input.durationSec > MAX_CALL_SECONDS) {
    return err(invalid(`durationSec must be between 0 and ${MAX_CALL_SECONDS}`));
  }
  return ok({
    callId: input.callId,
    media: input.media,
    outcome: input.outcome,
    durationSec: input.outcome === 'completed' ? Math.floor(input.durationSec) : 0,
  });
};

/**
 * The calls kill switch (`CALLS_ENABLED`, D-153). **Unset (or empty) means on**: `make dev`, tests and
 * every environment before this existed keep working, and Terraform sets it explicitly for dev. Once it
 * *is* set, only an explicit yes (`true`, `1`, `on`, `yes`) keeps calls on and **anything else turns
 * them off** — a kill switch must fail towards off, so an operator's typo ("flase") disables calls
 * instead of silently leaving them running.
 */
export const parseCallsEnabled = (value: string | undefined): boolean => {
  if (value === undefined || value.trim() === '') return true;
  return ['true', '1', 'on', 'yes'].includes(value.trim().toLowerCase());
};

/** STUN needs no account and no secret; the public servers are the default (FR-14.3). */
export const DEFAULT_STUN_URLS: readonly string[] = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];
