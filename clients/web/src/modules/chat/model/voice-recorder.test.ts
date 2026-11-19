import { describe, expect, it } from 'vitest';
import { en } from '@web/shared/i18n';
import {
  ANNOUNCEMENT_KEYS,
  BLOCKED_MESSAGE_KEYS,
  IDLE_RECORDER,
  elapsedMs,
  isCapWarning,
  mapMicError,
  recorderReducer,
  secondsToCap,
} from './voice-recorder';
import type { RecorderEvent, RecorderState } from './voice-recorder';

const run = (events: readonly RecorderEvent[], from: RecorderState = IDLE_RECORDER): RecorderState =>
  events.reduce(recorderReducer, from);

const TAP: RecorderEvent = { type: 'tap', inCall: false, supported: true };

const recording = (at = 1000): RecorderState => run([TAP, { type: 'granted', now: at }]);
const draftOf = (ms: number): RecorderState => recorderReducer(recording(0), { type: 'stop', now: ms });

describe('starting', () => {
  it('a tap asks for permission; granting starts recording and says so', () => {
    const asking = run([TAP]);
    expect(asking.phase).toBe('requesting-permission');
    const started = recorderReducer(asking, { type: 'granted', now: 5000 });
    expect(started.phase).toBe('recording');
    expect(started.runningSince).toBe(5000);
    expect(started.announcement?.key).toBe('started');
  });

  it('a second tap while busy changes nothing', () => {
    const state = recording();
    expect(recorderReducer(state, TAP)).toBe(state);
  });

  it('is blocked, before the browser is asked, when a call has the microphone', () => {
    const state = run([{ type: 'tap', inCall: true, supported: true }]);
    expect(state).toMatchObject({ phase: 'blocked', blocked: 'in-call' });
  });

  it('is blocked when MediaRecorder cannot write a usable format', () => {
    expect(run([{ type: 'tap', inCall: false, supported: false }])).toMatchObject({
      phase: 'blocked',
      blocked: 'unsupported',
    });
  });

  it('maps permission errors, and a blocked recorder can be tried again with a tap', () => {
    const denied = run([TAP, { type: 'permission-failed', errorName: 'NotAllowedError' }]);
    expect(denied).toMatchObject({ phase: 'blocked', blocked: 'denied' });
    expect(recorderReducer(denied, TAP).phase).toBe('requesting-permission');
    expect(recorderReducer(denied, { type: 'dismiss' })).toMatchObject({ phase: 'idle', blocked: null });
  });

  it('ignores a late grant after the person cancelled while the prompt was open', () => {
    const state = run([TAP, { type: 'cancel' }, { type: 'granted', now: 1 }]);
    expect(state.phase).toBe('idle');
  });
});

describe('mapMicError', () => {
  it('NotAllowedError is denied, NotFoundError is no microphone, the rest is busy', () => {
    expect(mapMicError('NotAllowedError')).toBe('denied');
    expect(mapMicError('SecurityError')).toBe('denied');
    expect(mapMicError('NotFoundError')).toBe('no-microphone');
    expect(mapMicError('NotReadableError')).toBe('busy');
    expect(mapMicError('AbortError')).toBe('busy');
    expect(mapMicError('SomethingNew')).toBe('busy');
    expect(mapMicError(undefined)).toBe('busy');
  });
});

describe('the clock', () => {
  it('counts from the first grant and accumulates over pause and resume', () => {
    let state = recording(1000);
    expect(elapsedMs(state, 4000)).toBe(3000);
    state = recorderReducer(state, { type: 'pause', now: 4000 });
    expect(state.phase).toBe('paused');
    expect(elapsedMs(state, 99_000)).toBe(3000); // paused time does not count
    state = recorderReducer(state, { type: 'resume', now: 10_000 });
    expect(elapsedMs(state, 12_000)).toBe(5000);
    state = recorderReducer(state, { type: 'stop', now: 12_000 });
    expect(state).toMatchObject({ phase: 'draft', durationMs: 5000 });
    expect(elapsedMs(state, 500_000)).toBe(5000);
  });

  it('pause and resume are ignored in the wrong phase', () => {
    expect(recorderReducer(IDLE_RECORDER, { type: 'pause', now: 1 })).toBe(IDLE_RECORDER);
    const state = recording();
    expect(recorderReducer(state, { type: 'resume', now: 2 })).toBe(state);
  });
});

describe('too short', () => {
  it('drops a take under 1000 ms silently', () => {
    const before = recording(1000);
    const state = recorderReducer(before, { type: 'stop', now: 1999 });
    expect(state.phase).toBe('idle');
    // Nothing new to say: the announcement is the old one, unchanged, so a live region stays quiet.
    expect(state.announcement).toBe(before.announcement);
  });

  it('keeps a take of exactly 1000 ms', () => {
    const state = recorderReducer(recording(1000), { type: 'stop', now: 2000 });
    expect(state).toMatchObject({ phase: 'draft', durationMs: 1000 });
  });

  it('adds up the running stretches around a pause', () => {
    let state = recording(0);
    state = recorderReducer(state, { type: 'pause', now: 600 });
    state = recorderReducer(state, { type: 'resume', now: 5000 });
    expect(recorderReducer(state, { type: 'stop', now: 5600 })).toMatchObject({ durationMs: 1200 });
  });
});

describe('the five-minute cap', () => {
  it('warns once at 290000 ms and not before', () => {
    let state = recording(0);
    state = recorderReducer(state, { type: 'tick', now: 289_999 });
    expect(state.warned).toBe(false);
    state = recorderReducer(state, { type: 'tick', now: 290_000 });
    expect(state.warned).toBe(true);
    expect(state.announcement?.key).toBe('warning');
    const again = recorderReducer(state, { type: 'tick', now: 295_000 });
    expect(again).toBe(state);
  });

  it('stops into a DRAFT at 300000 ms, never into a send', () => {
    let state = recording(0);
    state = recorderReducer(state, { type: 'tick', now: 299_999 });
    expect(state.phase).toBe('recording');
    state = recorderReducer(state, { type: 'tick', now: 300_000 });
    expect(state).toMatchObject({ phase: 'draft', durationMs: 300_000, capped: true });
    expect(state.announcement?.key).toBe('capped');
  });

  it('caps the length at 300000 even if the tick was late (a throttled background tab)', () => {
    const state = recorderReducer(recording(0), { type: 'tick', now: 421_000 });
    expect(state.durationMs).toBe(300_000);
  });

  it('a late stop is clamped too', () => {
    const state = recorderReducer(recording(0), { type: 'stop', now: 999_000 });
    expect(state.durationMs).toBe(300_000);
  });

  it('knows the warning window and the seconds left', () => {
    expect(isCapWarning(289_999)).toBe(false);
    expect(isCapWarning(290_000)).toBe(true);
    expect(isCapWarning(299_999)).toBe(true);
    expect(isCapWarning(300_000)).toBe(false);
    expect(secondsToCap(290_000)).toBe(10);
    expect(secondsToCap(299_001)).toBe(1);
    expect(secondsToCap(400_000)).toBe(0);
  });

  it('does not tick while paused', () => {
    const paused = recorderReducer(recording(0), { type: 'pause', now: 1000 });
    expect(recorderReducer(paused, { type: 'tick', now: 999_000 })).toBe(paused);
  });
});

describe('cancel', () => {
  it('goes back to idle from every live phase and says so', () => {
    const live = [
      run([TAP]),
      recording(),
      recorderReducer(recording(0), { type: 'pause', now: 3000 }),
      draftOf(3000),
    ];
    for (const state of live) {
      const cancelled = recorderReducer(state, { type: 'cancel' });
      expect(cancelled.phase).toBe('idle');
      expect(cancelled.announcement?.key).toBe('cancelled');
    }
  });

  it('cancels a failed upload (the trash on a failed bubble)', () => {
    const failed = run([{ type: 'upload-start' }, { type: 'upload-failed' }], draftOf(3000));
    expect(failed.phase).toBe('failed');
    expect(recorderReducer(failed, { type: 'cancel' }).phase).toBe('idle');
  });

  it('cannot cancel a message that is already uploading', () => {
    const uploading = run([{ type: 'upload-start' }], draftOf(3000));
    expect(recorderReducer(uploading, { type: 'cancel' })).toBe(uploading);
  });

  it('says "cancelled" every time, even twice in a row (the sequence number moves)', () => {
    const first = recorderReducer(recording(), { type: 'cancel' });
    const second = recorderReducer(recorderReducer(first, TAP), { type: 'cancel' });
    expect(second.announcement?.seq).toBeGreaterThan(first.announcement?.seq ?? 0);
  });
});

describe('uploading', () => {
  it('draft, uploading, then idle announcing "sent"', () => {
    let state = recorderReducer(draftOf(4000), { type: 'upload-start' });
    expect(state).toMatchObject({ phase: 'uploading', uploadPercent: null });
    state = recorderReducer(state, { type: 'upload-progress', percent: 42.4 });
    expect(state.uploadPercent).toBe(42);
    state = recorderReducer(state, { type: 'upload-done' });
    expect(state.phase).toBe('idle');
    expect(state.announcement?.key).toBe('sent');
  });

  it('a failure keeps the take (duration) so Retry sends the same one', () => {
    const failed = run([{ type: 'upload-start' }, { type: 'upload-failed' }], draftOf(4000));
    expect(failed).toMatchObject({ phase: 'failed', durationMs: 4000 });
    const retry = recorderReducer(failed, { type: 'upload-start' });
    expect(retry).toMatchObject({ phase: 'uploading', durationMs: 4000 });
  });

  it('clamps progress and ignores events out of phase', () => {
    const draft = draftOf(4000);
    const uploading = recorderReducer(draft, { type: 'upload-start' });
    expect(recorderReducer(uploading, { type: 'upload-progress', percent: 250 }).uploadPercent).toBe(100);
    expect(recorderReducer(uploading, { type: 'upload-progress', percent: -5 }).uploadPercent).toBe(0);
    expect(recorderReducer(draft, { type: 'upload-done' })).toBe(draft);
    expect(recorderReducer(draft, { type: 'upload-failed' })).toBe(draft);
  });
});

describe('the words', () => {
  it('every reason and announcement has an English sentence', () => {
    const keys = [...Object.values(BLOCKED_MESSAGE_KEYS), ...Object.values(ANNOUNCEMENT_KEYS)];
    expect(keys.filter((key) => !(key in en))).toEqual([]);
  });
});
