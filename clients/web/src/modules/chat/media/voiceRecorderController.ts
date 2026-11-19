import type { MediaDto } from '@chat/contract/api/message';
import type { FailureText } from '@web/shared/i18n';
import { percentOf } from '@web/modules/chat/model/staged-attachments';
import { downsamplePeaks } from '@web/modules/chat/model/voice-media';
import { IDLE_RECORDER, elapsedMs, recorderReducer } from '@web/modules/chat/model/voice-recorder';
import type { RecorderEvent, RecorderState } from '@web/modules/chat/model/voice-recorder';
import type { VoiceMeta, VoiceUploadResult } from './attachVoice';
import type { UploadProgress } from './upload';
import type { VoiceCapture, VoiceCaptureSession } from './voiceCapture';

/** How often the level is sampled for the live bars and the stored peaks. */
export const LEVEL_SAMPLE_MS = 75;
/** How many of the newest samples the live bars show. */
export const LIVE_BAR_COUNT = 32;

/** Where a finished recording goes — fixed when the upload starts, so a later conversation switch cannot redirect it. */
export interface VoiceTarget {
  upload(
    blob: Blob,
    meta: VoiceMeta,
    onProgress: (progress: UploadProgress) => void,
  ): Promise<VoiceUploadResult>;
  /** Called once with the uploaded `media` block: the caller sends the message. */
  deliver(media: MediaDto): void;
}

export interface VoiceControllerDeps {
  readonly capture: VoiceCapture;
  /** Monotonic milliseconds. */
  readonly now: () => number;
  readonly setInterval: (callback: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
  /** A call owns the microphone. */
  readonly isInCall: () => boolean;
  /** Read when an upload starts. */
  readonly target: () => VoiceTarget;
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
}

export interface VoiceRecorderSnapshot {
  readonly state: RecorderState;
  /** The take's length at the last update, by our own clock. */
  readonly elapsedMs: number;
  /** The newest levels, 0..1, for the live bars. */
  readonly liveLevels: readonly number[];
  /** The waveform the message will carry; present once there is something to preview. */
  readonly peaks: readonly number[] | null;
  /** A playable object URL of what has been recorded (paused or stopped), or `null`. */
  readonly previewUrl: string | null;
  /** The take has been finalised into a blob. While `false` in `draft`, Send waits for it. */
  readonly ready: boolean;
  /** Why the last upload failed. */
  readonly failure: FailureText | null;
}

/**
 * One voice take, from the first tap to the sent message, as a small external
 * store: the reducer decides what each event means, this object does the work —
 * the capture session, the 75 ms clock-and-level tick, the blob that survives a
 * failed upload.
 *
 * **It is not a React object**, on purpose. React 19 StrictMode runs every
 * effect twice in development; a recorder owned by an effect would ask for the
 * microphone twice. Here `dispose()` is the only way out, it leaves the object
 * reusable (idle), and a stream that arrives after it is released on the spot.
 */
export function createVoiceRecorderController(deps: VoiceControllerDeps) {
  let state: RecorderState = IDLE_RECORDER;
  let session: VoiceCaptureSession | null = null;
  let blob: Blob | null = null;
  let previewUrl: string | null = null;
  let failure: FailureText | null = null;
  let peaks: readonly number[] | null = null;
  let levels: number[] = [];
  let live: readonly number[] = [];
  let timer: unknown = null;
  let unsubscribeInterrupt: (() => void) | null = null;
  /** Bumped by every start/cancel/dispose: a promise that resolves for an older number is dropped. */
  let generation = 0;
  /** Send was pressed while the file was still being finalised. */
  let sendWhenReady = false;
  let clock = 0;

  const listeners = new Set<() => void>();
  let snapshot: VoiceRecorderSnapshot;

  const build = (): VoiceRecorderSnapshot => ({
    state,
    elapsedMs: elapsedMs(state, deps.now()),
    liveLevels: live,
    peaks,
    previewUrl,
    ready: blob !== null,
    failure,
  });
  const emit = (): void => {
    snapshot = build();
    for (const listener of [...listeners]) listener();
  };
  snapshot = build();

  const dispatch = (event: RecorderEvent): void => {
    state = recorderReducer(state, event);
  };
  // Read through a function: TypeScript cannot see that `dispatch` reassigns `state`, and would
  // narrow a direct `state.phase` check made before it.
  const phaseNow = (): RecorderState['phase'] => state.phase;

  const setPreview = (next: Blob | null): void => {
    if (previewUrl !== null) deps.revokeObjectURL(previewUrl);
    previewUrl = next === null ? null : deps.createObjectURL(next);
  };

  const stopTimer = (): void => {
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
  };

  /** Everything a take holds, dropped. The microphone included. */
  const reset = (): void => {
    stopTimer();
    unsubscribeInterrupt?.();
    unsubscribeInterrupt = null;
    session?.release();
    session = null;
    blob = null;
    peaks = null;
    levels = [];
    live = [];
    failure = null;
    sendWhenReady = false;
    setPreview(null);
  };

  const currentPeaks = (): readonly number[] => downsamplePeaks(levels);

  const startTimer = (): void => {
    stopTimer();
    timer = deps.setInterval(onTick, LEVEL_SAMPLE_MS);
  };

  /** The recorder is done (stopped or capped): get the file, then maybe send it. */
  const finalize = async (): Promise<void> => {
    const taken = session;
    const mine = generation;
    stopTimer();
    unsubscribeInterrupt?.();
    unsubscribeInterrupt = null;
    if (taken === null) return;
    // Let go of it before waiting: `stop()` releases the microphone itself when the file is complete.
    session = null;
    const file = await taken.stop();
    if (mine !== generation) return;
    if (state.phase !== 'draft') {
      // A take under a second was dropped by the reducer: nothing to keep.
      reset();
      emit();
      return;
    }
    blob = file;
    peaks = currentPeaks();
    setPreview(file);
    emit();
    if (sendWhenReady) {
      sendWhenReady = false;
      void upload();
    }
  };

  function onTick(): void {
    if (state.phase !== 'recording' || session === null) return;
    const level = session.level();
    levels.push(Number.isFinite(level) ? level : 0);
    live = levels.slice(-LIVE_BAR_COUNT);
    clock = deps.now();
    dispatch({ type: 'tick', now: clock });
    if (phaseNow() === 'draft') {
      // The five-minute cap: stop the recorder into a draft, never into a send.
      emit();
      void finalize();
      return;
    }
    emit();
  }

  const upload = async (): Promise<void> => {
    const file = blob;
    if (file === null || (state.phase !== 'draft' && state.phase !== 'failed')) return;
    const mine = generation;
    const target = deps.target();
    const meta: VoiceMeta = { durationMs: state.durationMs, peaks: peaks ?? currentPeaks() };
    failure = null;
    dispatch({ type: 'upload-start' });
    emit();

    const result = await target.upload(file, meta, (progress: UploadProgress) => {
      if (mine !== generation) return;
      dispatch({ type: 'upload-progress', percent: percentOf(progress.loadedBytes, progress.totalBytes) });
      emit();
    });

    if (result.ok) {
      // Delivered even if the person has since left the thread: the target was fixed when this began.
      target.deliver(result.media);
      if (mine !== generation) return;
      dispatch({ type: 'upload-done' });
      reset();
      emit();
      return;
    }
    if (mine !== generation) return;
    failure = result.failure;
    dispatch({ type: 'upload-failed' });
    emit();
  };

  const controller = {
    getSnapshot: (): VoiceRecorderSnapshot => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** The first mic tap. The only place the microphone is asked for. */
    start(): void {
      if (state.phase !== 'idle' && state.phase !== 'blocked') return;
      reset();
      dispatch({ type: 'tap', inCall: deps.isInCall(), supported: deps.capture.isSupported() });
      emit();
      if (phaseNow() !== 'requesting-permission') return;

      generation += 1;
      const mine = generation;
      deps.capture.start().then(
        (started) => {
          if (mine !== generation || phaseNow() !== 'requesting-permission') {
            // Cancelled or disposed while the prompt was open: the stream must not outlive that.
            started.release();
            return;
          }
          session = started;
          levels = [];
          live = [];
          clock = deps.now();
          dispatch({ type: 'granted', now: clock });
          unsubscribeInterrupt = started.onInterrupted(() => {
            // A call or an unplugged headset took the microphone: keep what was recorded.
            if (mine === generation && (state.phase === 'recording' || state.phase === 'paused')) {
              controller.stop();
            }
          });
          startTimer();
          emit();
        },
        (error: unknown) => {
          if (mine !== generation) return;
          dispatch({
            type: 'permission-failed',
            errorName: error instanceof Error ? error.name : undefined,
          });
          emit();
        },
      );
    },

    pause(): void {
      if (state.phase !== 'recording' || session === null) return;
      const mine = generation;
      session.pause();
      stopTimer();
      dispatch({ type: 'pause', now: deps.now() });
      peaks = currentPeaks();
      emit();
      // A preview of what has been said so far, so a paused take can be listened to before resuming.
      void session.snapshot().then((partial) => {
        if (mine !== generation || state.phase !== 'paused') return;
        setPreview(partial);
        emit();
      });
    },

    resume(): void {
      if (state.phase !== 'paused' || session === null) return;
      session.resume();
      setPreview(null);
      peaks = null;
      dispatch({ type: 'resume', now: deps.now() });
      startTimer();
      emit();
    },

    /** Stops into a draft that can be listened to, then sent. */
    stop(): void {
      if (state.phase !== 'recording' && state.phase !== 'paused') return;
      dispatch({ type: 'stop', now: deps.now() });
      emit();
      void finalize();
    },

    /** Stops if needed, then uploads. Under a second it just discards, silently. */
    send(): void {
      switch (state.phase) {
        case 'recording':
        case 'paused':
          sendWhenReady = true;
          controller.stop();
          return;
        case 'draft':
          if (blob === null) sendWhenReady = true;
          else void upload();
          return;
        case 'failed':
          void upload();
          return;
        default:
      }
    },

    /** Retry after a failed upload: the same blob, a fresh presign. */
    retry(): void {
      if (state.phase === 'failed') void upload();
    },

    /** The trash. No confirmation: a recording is cheap to make again. */
    cancel(): void {
      if (state.phase === 'idle' || state.phase === 'uploading') return;
      generation += 1;
      dispatch({ type: 'cancel' });
      reset();
      emit();
    },

    /** Dismiss a blocked message. */
    dismiss(): void {
      if (state.phase !== 'blocked') return;
      dispatch({ type: 'dismiss' });
      emit();
    },

    /** Leaving: release everything. Reusable afterwards (idle). An upload in flight still delivers. */
    dispose(): void {
      generation += 1;
      state = IDLE_RECORDER;
      reset();
      emit();
    },
  };

  return controller;
}

export type VoiceRecorderController = ReturnType<typeof createVoiceRecorderController>;
