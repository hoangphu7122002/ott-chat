import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaDto } from '@chat/contract/api/message';
import { isValidPeaks } from '@web/modules/chat/model/voice-media';
import { createFakeCapture } from './voice-test-kit';
import type { FakeCaptureControls } from './voice-test-kit';
import type { VoiceUploadResult } from './attachVoice';
import { createVoiceRecorderController, LEVEL_SAMPLE_MS } from './voiceRecorderController';
import type { VoiceTarget } from './voiceRecorderController';

/**
 * The controller with a hand-driven clock and interval: a take of five minutes
 * runs in microseconds, and every "when" is exact.
 */

const UPLOADED: MediaDto = { key: 'uploads/u/1', contentType: 'audio/webm', sizeBytes: 10, durationMs: 1 };

interface Rig {
  readonly capture: FakeCaptureControls;
  readonly controller: ReturnType<typeof createVoiceRecorderController>;
  readonly upload: ReturnType<typeof vi.fn>;
  readonly deliver: ReturnType<typeof vi.fn>;
  inCall: boolean;
  uploadResult: Promise<VoiceUploadResult> | VoiceUploadResult;
  /** Moves the clock and fires the interval for every 75 ms that passed. */
  advance(ms: number): void;
  revoked: string[];
}

function rig(): Rig {
  const capture = createFakeCapture();
  let clock = 1_000_000;
  let tick: (() => void) | null = null;
  const revoked: string[] = [];
  let urlCounter = 0;
  const upload = vi.fn();
  const deliver = vi.fn();
  const state: Rig = {
    capture,
    inCall: false,
    uploadResult: { ok: true, media: UPLOADED },
    upload,
    deliver,
    revoked,
    advance: (ms) => {
      let left = ms;
      while (left > 0) {
        const step = Math.min(LEVEL_SAMPLE_MS, left);
        clock += step;
        left -= step;
        if (step === LEVEL_SAMPLE_MS) tick?.();
      }
    },
    controller: undefined as never,
  };
  const target: VoiceTarget = {
    upload: (blob, meta, onProgress) => {
      upload(blob, meta, onProgress);
      return Promise.resolve(state.uploadResult);
    },
    deliver: (media) => deliver(media),
  };
  (state as { controller: Rig['controller'] }).controller = createVoiceRecorderController({
    capture: capture.capture,
    now: () => clock,
    setInterval: (callback) => {
      tick = callback;
      return 1;
    },
    clearInterval: () => {
      tick = null;
    },
    isInCall: () => state.inCall,
    target: () => target,
    createObjectURL: () => `blob:fake/${(urlCounter += 1)}`,
    revokeObjectURL: (url) => {
      revoked.push(url);
    },
  });
  return state;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

async function startRecording(r: Rig): Promise<void> {
  r.controller.start();
  await flush();
}

let r: Rig;
beforeEach(() => {
  r = rig();
});

describe('starting', () => {
  it('asks for the microphone only on start(), and records once granted', async () => {
    expect(r.capture.start).not.toHaveBeenCalled();
    r.controller.start();
    expect(r.controller.getSnapshot().state.phase).toBe('requesting-permission');
    expect(r.capture.start).toHaveBeenCalledTimes(1);
    await flush();
    expect(r.controller.getSnapshot().state.phase).toBe('recording');
  });

  it('a second start() while recording asks nothing more', async () => {
    await startRecording(r);
    r.controller.start();
    expect(r.capture.start).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'no-microphone'],
    ['NotReadableError', 'busy'],
    ['WeirdError', 'busy'],
  ])('maps %s to %s', async (errorName, reason) => {
    r.capture.rejectWith = errorName;
    await startRecording(r);
    expect(r.controller.getSnapshot().state).toMatchObject({ phase: 'blocked', blocked: reason });
  });

  it('is blocked, without asking the browser, while a call has the microphone', () => {
    r.inCall = true;
    r.controller.start();
    expect(r.controller.getSnapshot().state).toMatchObject({ phase: 'blocked', blocked: 'in-call' });
    expect(r.capture.start).not.toHaveBeenCalled();
  });

  it('is blocked, without asking, when the browser cannot record', () => {
    r.capture.supported = false;
    r.controller.start();
    expect(r.controller.getSnapshot().state).toMatchObject({ phase: 'blocked', blocked: 'unsupported' });
    expect(r.capture.start).not.toHaveBeenCalled();
  });

  it('can be tried again after a block is dismissed', async () => {
    r.capture.rejectWith = 'NotAllowedError';
    await startRecording(r);
    r.controller.dismiss();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
    r.capture.rejectWith = null;
    await startRecording(r);
    expect(r.controller.getSnapshot().state.phase).toBe('recording');
  });

  it('releases a stream that arrives after the person cancelled while the prompt was open', async () => {
    const gate = r.capture.hold();
    r.controller.start();
    r.controller.cancel();
    gate.resolve();
    await flush();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
    expect(r.capture.sessions[0]?.spies.release).toHaveBeenCalled();
  });
});

describe('the take', () => {
  it('measures duration by its own clock, across pause and resume', async () => {
    await startRecording(r);
    r.advance(2000);
    r.controller.pause();
    r.advance(60_000); // paused: does not count
    r.controller.resume();
    r.advance(1500);
    r.controller.stop();
    await flush();
    expect(r.controller.getSnapshot().state).toMatchObject({ phase: 'draft', durationMs: 3500 });
  });

  it('collects levels while recording and downsamples them to 48 valid peaks', async () => {
    await startRecording(r);
    const session = r.capture.sessions[0];
    for (let i = 0; i < 60; i += 1) {
      if (session) session.level = i % 2 === 0 ? 1 : 0.1;
      r.advance(LEVEL_SAMPLE_MS);
    }
    r.controller.stop();
    await flush();
    const { peaks } = r.controller.getSnapshot();
    expect(peaks).toHaveLength(48);
    expect(isValidPeaks(peaks ?? [])).toBe(true);
    expect(Math.max(...(peaks ?? []))).toBe(255);
  });

  it('keeps the newest levels for the live bars', async () => {
    await startRecording(r);
    const session = r.capture.sessions[0];
    if (session) session.level = 0.8;
    r.advance(LEVEL_SAMPLE_MS * 50);
    const { liveLevels } = r.controller.getSnapshot();
    expect(liveLevels).toHaveLength(32);
    expect(liveLevels.every((level) => level === 0.8)).toBe(true);
  });

  it('pausing pauses the recorder and makes a preview of what exists; resuming drops it', async () => {
    await startRecording(r);
    r.advance(2000);
    r.controller.pause();
    await flush();
    const session = r.capture.sessions[0];
    expect(session?.spies.pause).toHaveBeenCalled();
    expect(r.controller.getSnapshot().previewUrl).toMatch(/^blob:/);
    expect(r.controller.getSnapshot().state.phase).toBe('paused');
    r.controller.resume();
    expect(session?.spies.resume).toHaveBeenCalled();
    expect(r.controller.getSnapshot().previewUrl).toBeNull();
    expect(r.revoked).toHaveLength(1);
  });

  it('stop() gives a draft with a preview URL and releases the microphone', async () => {
    await startRecording(r);
    r.advance(3000);
    r.controller.stop();
    await flush();
    const snap = r.controller.getSnapshot();
    expect(snap.state.phase).toBe('draft');
    expect(snap.ready).toBe(true);
    expect(snap.previewUrl).toMatch(/^blob:/);
    expect(r.capture.sessions[0]?.spies.release).toHaveBeenCalled();
  });

  it('a take under a second is discarded silently: nothing to preview, nothing uploaded', async () => {
    await startRecording(r);
    r.advance(900);
    r.controller.stop();
    await flush();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
    expect(r.controller.getSnapshot().previewUrl).toBeNull();
    expect(r.capture.sessions[0]?.spies.release).toHaveBeenCalled();
    r.controller.send();
    expect(r.upload).not.toHaveBeenCalled();
  });

  it('Send under a second also discards instead of uploading', async () => {
    await startRecording(r);
    r.advance(500);
    r.controller.send();
    await flush();
    expect(r.upload).not.toHaveBeenCalled();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
  });

  it('keeps what was recorded when the microphone is taken away (a call, an unplugged headset)', async () => {
    await startRecording(r);
    r.advance(4000);
    r.capture.sessions[0]?.interrupt();
    await flush();
    expect(r.controller.getSnapshot().state).toMatchObject({ phase: 'draft', durationMs: 4000 });
  });
});

describe('the five-minute cap', () => {
  it('warns at 290 s and then stops into a DRAFT at 300 s: it never sends by itself', async () => {
    await startRecording(r);
    r.advance(289_000);
    expect(r.controller.getSnapshot().state.warned).toBe(false);
    // The 75 ms tick that follows 290 s: the cap is checked on ticks, so it fires at most one tick late.
    r.advance(1000 + LEVEL_SAMPLE_MS);
    expect(r.controller.getSnapshot().state.warned).toBe(true);
    expect(r.controller.getSnapshot().state.phase).toBe('recording');
    r.advance(10_000);
    await flush();
    const snap = r.controller.getSnapshot();
    expect(snap.state).toMatchObject({ phase: 'draft', capped: true, durationMs: 300_000 });
    expect(snap.ready).toBe(true);
    expect(r.upload).not.toHaveBeenCalled();
    expect(r.deliver).not.toHaveBeenCalled();
    expect(r.capture.sessions[0]?.spies.stop).toHaveBeenCalled();
  });
});

describe('sending', () => {
  it('draft, then Send: uploads the take with its own duration and peaks, delivers the media, goes idle', async () => {
    await startRecording(r);
    r.advance(5000);
    r.controller.stop();
    await flush();
    r.controller.send();
    await flush();
    expect(r.upload).toHaveBeenCalledTimes(1);
    const [blob, meta] = r.upload.mock.calls[0] as [Blob, { durationMs: number; peaks: number[] }];
    expect(blob).toBe(r.capture.sessions[0]?.blob);
    expect(meta.durationMs).toBe(5000);
    expect(meta.peaks).toHaveLength(48);
    expect(r.deliver).toHaveBeenCalledWith(UPLOADED);
    const snap = r.controller.getSnapshot();
    expect(snap.state.phase).toBe('idle');
    expect(snap.state.announcement?.key).toBe('sent');
    expect(snap.previewUrl).toBeNull();
  });

  it('Send while recording stops first, then uploads once the file is complete', async () => {
    await startRecording(r);
    r.advance(2500);
    r.controller.send();
    await flush();
    expect(r.upload).toHaveBeenCalledTimes(1);
    expect(r.deliver).toHaveBeenCalledTimes(1);
  });

  it('Send while paused works the same', async () => {
    await startRecording(r);
    r.advance(2500);
    r.controller.pause();
    r.controller.send();
    await flush();
    expect(r.upload).toHaveBeenCalledTimes(1);
  });

  it('reports upload progress as a percentage', async () => {
    let finish: (value: VoiceUploadResult) => void = () => undefined;
    r.uploadResult = new Promise<VoiceUploadResult>((resolve) => {
      finish = resolve;
    });
    await startRecording(r);
    r.advance(2000);
    r.controller.send();
    await flush();
    expect(r.controller.getSnapshot().state.phase).toBe('uploading');
    const onProgress = r.upload.mock.calls[0]?.[2] as (p: {
      loadedBytes: number;
      totalBytes: number;
    }) => void;
    onProgress({ loadedBytes: 25, totalBytes: 100 });
    expect(r.controller.getSnapshot().state.uploadPercent).toBe(25);
    finish({ ok: true, media: UPLOADED });
  });

  it('a failed upload keeps the very same blob; Retry sends it again and delivers once', async () => {
    r.uploadResult = { ok: false, failure: { key: 'attach.uploadFailed' } };
    await startRecording(r);
    r.advance(4000);
    r.controller.send();
    await flush();
    let snap = r.controller.getSnapshot();
    expect(snap.state).toMatchObject({ phase: 'failed', durationMs: 4000 });
    expect(snap.failure).toEqual({ key: 'attach.uploadFailed' });
    expect(snap.ready).toBe(true);
    expect(snap.previewUrl).toMatch(/^blob:/);
    expect(r.deliver).not.toHaveBeenCalled();

    r.uploadResult = { ok: true, media: UPLOADED };
    r.controller.retry();
    await flush();
    expect(r.upload).toHaveBeenCalledTimes(2);
    expect(r.upload.mock.calls[1]?.[0]).toBe(r.upload.mock.calls[0]?.[0]);
    expect(r.deliver).toHaveBeenCalledTimes(1);
    snap = r.controller.getSnapshot();
    expect(snap.state.phase).toBe('idle');
    expect(snap.failure).toBeNull();
  });

  it('a failed take can be thrown away', async () => {
    r.uploadResult = { ok: false, failure: { key: 'attach.uploadFailed' } };
    await startRecording(r);
    r.advance(4000);
    r.controller.send();
    await flush();
    r.controller.cancel();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
    expect(r.controller.getSnapshot().ready).toBe(false);
  });

  it('cannot be cancelled while its upload is in flight', async () => {
    r.uploadResult = new Promise<VoiceUploadResult>(() => undefined);
    await startRecording(r);
    r.advance(2000);
    r.controller.send();
    await flush();
    r.controller.cancel();
    expect(r.controller.getSnapshot().state.phase).toBe('uploading');
  });
});

describe('cancel and leaving', () => {
  it('cancel releases the microphone, drops the blob and the preview, and says so', async () => {
    await startRecording(r);
    r.advance(3000);
    r.controller.cancel();
    const snap = r.controller.getSnapshot();
    expect(snap.state.phase).toBe('idle');
    expect(snap.state.announcement?.key).toBe('cancelled');
    expect(r.capture.sessions[0]?.spies.release).toHaveBeenCalled();
    expect(r.upload).not.toHaveBeenCalled();
  });

  it('cancel works from a draft and revokes the preview URL', async () => {
    await startRecording(r);
    r.advance(3000);
    r.controller.stop();
    await flush();
    r.controller.cancel();
    expect(r.revoked).toHaveLength(1);
    expect(r.controller.getSnapshot().ready).toBe(false);
  });

  it('dispose releases the microphone mid-take and stops the clock', async () => {
    await startRecording(r);
    r.advance(1500);
    r.controller.dispose();
    expect(r.capture.sessions[0]?.spies.release).toHaveBeenCalled();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
  });

  it('dispose while the prompt is open releases the stream that arrives later', async () => {
    const gate = r.capture.hold();
    r.controller.start();
    r.controller.dispose();
    gate.resolve();
    await flush();
    expect(r.capture.sessions[0]?.spies.release).toHaveBeenCalled();
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
  });

  it('is reusable after dispose (React StrictMode runs the cleanup once and starts again)', async () => {
    r.controller.dispose();
    await startRecording(r);
    expect(r.controller.getSnapshot().state.phase).toBe('recording');
  });

  it('an upload in flight when the person leaves is still delivered, to the target it began with', async () => {
    let finish: (value: VoiceUploadResult) => void = () => undefined;
    r.uploadResult = new Promise<VoiceUploadResult>((resolve) => {
      finish = resolve;
    });
    await startRecording(r);
    r.advance(2000);
    r.controller.send();
    await flush();
    r.controller.dispose();
    finish({ ok: true, media: UPLOADED });
    await flush();
    expect(r.deliver).toHaveBeenCalledWith(UPLOADED);
    expect(r.controller.getSnapshot().state.phase).toBe('idle');
  });
});
