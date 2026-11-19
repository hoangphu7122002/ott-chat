import type { MessageKey } from '@web/shared/i18n';
import { VOICE_CAP_WARNING_MS, VOICE_MAX_RECORD_MS, VOICE_MIN_RECORD_MS } from './voice-media';

/**
 * The recorder's state machine (FR-5.14, D-166): every transition a voice take
 * can make, as one pure reducer. The hook and the browser's `MediaRecorder` do
 * the work; this decides what the work means.
 *
 * ```
 * idle ─tap→ requesting-permission ─granted→ recording ⇄ paused
 *   ▲  └────→ blocked (denied · no-microphone · busy · in-call · unsupported)
 *   │                     recording/paused ─stop→ draft ─upload-start→ uploading
 *   │                                                   ↑                 │  └─done→ idle
 *   └──── cancel / too short / done ──────── failed ←───┴──── upload-failed
 * ```
 *
 * **Time is the caller's clock.** Every event that needs the time carries `now`,
 * and the length of a take is `bankedMs + (now − runningSince)`, accumulated over
 * pauses. It is never read from the recording's own metadata: a webm file from
 * `MediaRecorder` reports `Infinity` for its duration.
 */

export type BlockedReason = 'denied' | 'no-microphone' | 'busy' | 'in-call' | 'unsupported';

export type RecorderPhase =
  'idle' | 'requesting-permission' | 'recording' | 'paused' | 'draft' | 'uploading' | 'failed' | 'blocked';

/** What the polite live region says — never the running clock. */
export type RecorderAnnouncement =
  'started' | 'paused' | 'resumed' | 'cancelled' | 'draft' | 'capped' | 'warning' | 'sent' | 'failed';

export interface RecorderState {
  readonly phase: RecorderPhase;
  /** Set exactly when `phase` is `blocked`. */
  readonly blocked: BlockedReason | null;
  /** Milliseconds recorded before the current running stretch began. */
  readonly bankedMs: number;
  /** When the current running stretch began; `null` unless `recording`. */
  readonly runningSince: number | null;
  /** The finished length: set once the take leaves `recording`/`paused` for `draft` and after. */
  readonly durationMs: number;
  /** The draft exists because the five-minute cap stopped the take, not because the person did. */
  readonly capped: boolean;
  /** The ten-second warning has been given for this take. */
  readonly warned: boolean;
  /** 0–100 while uploading, `null` before the first progress event. */
  readonly uploadPercent: number | null;
  /** `seq` makes the same message twice in a row still a change the live region speaks. */
  readonly announcement: { readonly key: RecorderAnnouncement; readonly seq: number } | null;
}

export type RecorderEvent =
  | { readonly type: 'tap'; readonly inCall: boolean; readonly supported: boolean }
  | { readonly type: 'granted'; readonly now: number }
  | { readonly type: 'permission-failed'; readonly errorName: string | undefined }
  | { readonly type: 'tick'; readonly now: number }
  | { readonly type: 'pause'; readonly now: number }
  | { readonly type: 'resume'; readonly now: number }
  | { readonly type: 'stop'; readonly now: number }
  | { readonly type: 'upload-start' }
  | { readonly type: 'upload-progress'; readonly percent: number }
  | { readonly type: 'upload-failed' }
  | { readonly type: 'upload-done' }
  | { readonly type: 'cancel' }
  | { readonly type: 'dismiss' };

export const IDLE_RECORDER: RecorderState = {
  phase: 'idle',
  blocked: null,
  bankedMs: 0,
  runningSince: null,
  durationMs: 0,
  capped: false,
  warned: false,
  uploadPercent: null,
  announcement: null,
};

/**
 * `getUserMedia` / `MediaRecorder` error name → why the mic is unavailable.
 * `NotAllowedError` (and `SecurityError`, an insecure page) is a refusal the
 * person can undo in settings; `NotFoundError` is no input device at all;
 * `NotReadableError` — and anything unrecognised — is the microphone being held
 * by something else, which is the honest default: a call, another app.
 */
export function mapMicError(errorName: string | undefined): BlockedReason {
  switch (errorName) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-microphone';
    default:
      return 'busy';
  }
}

/** The sentence under a blocked recorder, per reason. */
export const BLOCKED_MESSAGE_KEYS = {
  denied: 'voice.blocked.denied',
  'no-microphone': 'voice.blocked.noMicrophone',
  busy: 'voice.blocked.busy',
  'in-call': 'voice.blocked.inCall',
  unsupported: 'voice.blocked.unsupported',
} as const satisfies Readonly<Record<BlockedReason, MessageKey>>;

/** The live region's sentence per announcement. */
export const ANNOUNCEMENT_KEYS = {
  started: 'voice.announce.started',
  paused: 'voice.announce.paused',
  resumed: 'voice.announce.resumed',
  cancelled: 'voice.announce.cancelled',
  draft: 'voice.announce.draft',
  capped: 'voice.announce.capped',
  warning: 'voice.announce.warning',
  sent: 'voice.announce.sent',
  failed: 'voice.announce.failed',
} as const satisfies Readonly<Record<RecorderAnnouncement, MessageKey>>;

/** How long the take is at `now`, by the caller's clock. */
export function elapsedMs(state: RecorderState, now: number): number {
  switch (state.phase) {
    case 'recording':
      return state.bankedMs + Math.max(0, now - (state.runningSince ?? now));
    case 'paused':
      return state.bankedMs;
    case 'draft':
    case 'uploading':
    case 'failed':
      return state.durationMs;
    default:
      return 0;
  }
}

/** The take is inside its last ten seconds (and not yet over). */
export function isCapWarning(elapsed: number): boolean {
  return elapsed >= VOICE_CAP_WARNING_MS && elapsed < VOICE_MAX_RECORD_MS;
}

/** Seconds to the cap, whole and rounded up, for the "10 seconds left" line. */
export function secondsToCap(elapsed: number): number {
  return Math.max(0, Math.ceil((VOICE_MAX_RECORD_MS - elapsed) / 1000));
}

/** A take is long enough to keep. Exactly one second is kept. */
export const isKeepable = (durationMs: number): boolean => durationMs >= VOICE_MIN_RECORD_MS;

const announce = (state: RecorderState, key: RecorderAnnouncement): RecorderState['announcement'] => ({
  key,
  seq: (state.announcement?.seq ?? 0) + 1,
});

/**
 * A clean slate that still carries the last announcement: `seq` only ever goes up
 * for one recorder, so the same sentence twice in a row (two cancels) is still a
 * change the live region speaks, and a silent reset speaks nothing.
 */
const fresh = (state: RecorderState, over: Partial<RecorderState>): RecorderState => ({
  ...IDLE_RECORDER,
  announcement: state.announcement,
  ...over,
});

const toIdle = (state: RecorderState, key: RecorderAnnouncement | null): RecorderState =>
  fresh(state, key === null ? {} : { announcement: announce(state, key) });

export function recorderReducer(state: RecorderState, event: RecorderEvent): RecorderState {
  switch (event.type) {
    case 'tap': {
      if (state.phase !== 'idle' && state.phase !== 'blocked') return state;
      if (!event.supported) return fresh(state, { phase: 'blocked', blocked: 'unsupported' });
      // A call owns the microphone: say so before asking for it, rather than let the
      // browser answer with an opaque NotReadableError.
      if (event.inCall) return fresh(state, { phase: 'blocked', blocked: 'in-call' });
      return fresh(state, { phase: 'requesting-permission' });
    }

    case 'granted': {
      if (state.phase !== 'requesting-permission') return state;
      return fresh(state, {
        phase: 'recording',
        runningSince: event.now,
        announcement: announce(state, 'started'),
      });
    }

    case 'permission-failed': {
      if (state.phase !== 'requesting-permission') return state;
      return fresh(state, { phase: 'blocked', blocked: mapMicError(event.errorName) });
    }

    case 'tick': {
      if (state.phase !== 'recording') return state;
      const elapsed = elapsedMs(state, event.now);
      // The cap stops the take into a DRAFT, never into a send: five minutes of
      // someone's voice must not leave the device unless they say so.
      if (elapsed >= VOICE_MAX_RECORD_MS) {
        return {
          ...state,
          phase: 'draft',
          bankedMs: VOICE_MAX_RECORD_MS,
          runningSince: null,
          durationMs: VOICE_MAX_RECORD_MS,
          capped: true,
          announcement: announce(state, 'capped'),
        };
      }
      if (!state.warned && isCapWarning(elapsed)) {
        return { ...state, warned: true, announcement: announce(state, 'warning') };
      }
      return state;
    }

    case 'pause': {
      if (state.phase !== 'recording') return state;
      return {
        ...state,
        phase: 'paused',
        bankedMs: elapsedMs(state, event.now),
        runningSince: null,
        announcement: announce(state, 'paused'),
      };
    }

    case 'resume': {
      if (state.phase !== 'paused') return state;
      return {
        ...state,
        phase: 'recording',
        runningSince: event.now,
        announcement: announce(state, 'resumed'),
      };
    }

    case 'stop': {
      if (state.phase !== 'recording' && state.phase !== 'paused') return state;
      const elapsed = Math.min(VOICE_MAX_RECORD_MS, Math.round(elapsedMs(state, event.now)));
      // Under a second: a slip, dropped silently — no announcement, no draft, nothing to undo.
      if (!isKeepable(elapsed)) return toIdle(state, null);
      return {
        ...state,
        phase: 'draft',
        bankedMs: elapsed,
        runningSince: null,
        durationMs: elapsed,
        announcement: announce(state, 'draft'),
      };
    }

    case 'upload-start': {
      if (state.phase !== 'draft' && state.phase !== 'failed') return state;
      return { ...state, phase: 'uploading', uploadPercent: null };
    }

    case 'upload-progress': {
      if (state.phase !== 'uploading') return state;
      return { ...state, uploadPercent: Math.min(100, Math.max(0, Math.round(event.percent))) };
    }

    case 'upload-failed': {
      if (state.phase !== 'uploading') return state;
      // `durationMs` stays: the blob is still held, and Retry sends exactly this take.
      return { ...state, phase: 'failed', uploadPercent: null, announcement: announce(state, 'failed') };
    }

    case 'upload-done': {
      if (state.phase !== 'uploading') return state;
      return toIdle(state, 'sent');
    }

    case 'cancel': {
      // An upload already in flight is not cancellable from here: it is a message on its way.
      if (state.phase === 'idle' || state.phase === 'uploading') return state;
      if (state.phase === 'blocked') return toIdle(state, null);
      return toIdle(state, 'cancelled');
    }

    case 'dismiss': {
      return state.phase === 'blocked' ? toIdle(state, null) : state;
    }
  }
}
