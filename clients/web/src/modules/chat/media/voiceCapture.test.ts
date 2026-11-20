import { describe, expect, it, vi } from 'vitest';
import { createBrowserVoiceCapture } from './voiceCapture';
import type { VoiceCaptureEnv } from './voiceCapture';
import { stripMimeParams, voiceFilename } from '@web/modules/chat/model/voice-media';

/**
 * The browser adapter against fakes of `getUserMedia`, `MediaRecorder` and Web Audio:
 * WHEN the microphone is asked for, WHICH options the recorder gets, and that
 * everything is released. What a real recorder writes is a manual check.
 */

class FakeTrack {
  stopped = false;
  private readonly ended = new Set<() => void>();
  stop = vi.fn(() => {
    this.stopped = true;
  });
  addEventListener(type: string, listener: () => void): void {
    if (type === 'ended') this.ended.add(listener);
  }
  end(): void {
    for (const listener of [...this.ended]) listener();
  }
}

class FakeStream {
  readonly track = new FakeTrack();
  getTracks = () => [this.track];
  getAudioTracks = () => [this.track];
}

class FakeRecorder {
  static supported = new Set<string>(['audio/webm;codecs=opus', 'audio/mp4']);
  static instances: FakeRecorder[] = [];
  static throwOnConstruct = false;
  static isTypeSupported = (mime: string): boolean => FakeRecorder.supported.has(mime);

  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  options: { mimeType?: string; audioBitsPerSecond?: number };
  timeslice: number | undefined;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(_stream: unknown, options: { mimeType?: string; audioBitsPerSecond?: number }) {
    if (FakeRecorder.throwOnConstruct) throw new Error('unsupported options');
    this.options = options;
    this.mimeType = options.mimeType ?? '';
    FakeRecorder.instances.push(this);
  }
  start(timeslice?: number): void {
    this.state = 'recording';
    this.timeslice = timeslice;
  }
  pause(): void {
    this.state = 'paused';
  }
  resume(): void {
    this.state = 'recording';
  }
  requestData(): void {
    this.emitData('chunk-from-flush');
  }
  stop(): void {
    this.emitData('final-chunk');
    this.state = 'inactive';
    this.onstop?.();
  }
  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emitData(content: string): void {
    this.ondataavailable?.({ data: new Blob([content]) });
    for (const listener of [...(this.listeners.get('dataavailable') ?? [])]) listener();
  }
}

class FakeAnalyser {
  fftSize = 0;
  fill = 128;
  getByteTimeDomainData(buffer: Uint8Array): void {
    buffer.fill(this.fill);
  }
  connect = vi.fn();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  analyser = new FakeAnalyser();
  closed = false;
  connectedToDestination = false;
  constructor() {
    FakeAudioContext.instances.push(this);
  }
  createAnalyser = () => this.analyser;
  createMediaStreamSource = () => ({ connect: () => undefined });
  resume = () => Promise.resolve();
  close = () => {
    this.closed = true;
    return Promise.resolve();
  };
}

function setup(over: Partial<VoiceCaptureEnv> = {}) {
  FakeRecorder.instances = [];
  FakeRecorder.supported = new Set(['audio/webm;codecs=opus', 'audio/mp4']);
  FakeRecorder.throwOnConstruct = false;
  FakeAudioContext.instances = [];
  const stream = new FakeStream();
  const getUserMedia = vi.fn(() => Promise.resolve(stream as unknown as MediaStream));
  const env: VoiceCaptureEnv = {
    getUserMedia,
    MediaRecorder: FakeRecorder as unknown as typeof MediaRecorder,
    AudioContext: FakeAudioContext as unknown as typeof AudioContext,
    ...over,
  };
  return { stream, getUserMedia, capture: createBrowserVoiceCapture(env) };
}

describe('support', () => {
  it('is supported only with getUserMedia, MediaRecorder and a writable container', () => {
    expect(setup().capture.isSupported()).toBe(true);
    FakeRecorder.supported = new Set();
    expect(
      createBrowserVoiceCapture({
        getUserMedia: vi.fn(),
        MediaRecorder: FakeRecorder as never,
      }).isSupported(),
    ).toBe(false);
    expect(setup({ MediaRecorder: undefined as never }).capture.isSupported()).toBe(false);
    expect(setup({ getUserMedia: undefined as never }).capture.isSupported()).toBe(false);
  });

  it('falls back to audio/mp4 when webm/opus is not writable', async () => {
    const { capture } = setup();
    FakeRecorder.supported = new Set(['audio/mp4']);
    const session = await capture.start();
    expect(session.mimeType).toBe('audio/mp4');
    expect(FakeRecorder.instances[0]?.options.mimeType).toBe('audio/mp4');
  });

  it('iPhone Safari profile (no webm): records audio/mp4 and hands back an m4a-typed blob', async () => {
    const { capture } = setup();
    FakeRecorder.supported = new Set(['audio/mp4']);
    expect(capture.isSupported()).toBe(true);
    const session = await capture.start();
    const blob = await session.stop();
    expect(blob.type).toBe('audio/mp4');
    expect(stripMimeParams(blob.type)).toBe('audio/mp4');
    expect(voiceFilename(blob.type)).toBe('voice-message.m4a');
  });
});

describe('asking for the microphone', () => {
  it('does not touch getUserMedia until start() is called', () => {
    const { getUserMedia, capture } = setup();
    capture.isSupported();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('asks once, for audio only, and records at a speech bitrate in one-second slices', async () => {
    const { getUserMedia, capture } = setup();
    await capture.start();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    const recorder = FakeRecorder.instances[0];
    expect(recorder?.options).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 28_000 });
    expect(recorder?.timeslice).toBe(1000);
    expect(recorder?.state).toBe('recording');
  });

  it('passes the browser error through untouched (the state machine maps it by name)', async () => {
    const error = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    const { capture } = setup({ getUserMedia: () => Promise.reject(error) });
    await expect(capture.start()).rejects.toBe(error);
  });

  it('rejects as NotSupportedError, and stops the tracks, when the recorder cannot be built', async () => {
    const { capture, stream } = setup();
    FakeRecorder.throwOnConstruct = true;
    await expect(capture.start()).rejects.toMatchObject({ name: 'NotSupportedError' });
    expect(stream.track.stopped).toBe(true);
  });

  it('rejects as NotSupportedError, before asking, when nothing can be recorded', async () => {
    const { capture, getUserMedia } = setup();
    FakeRecorder.supported = new Set();
    await expect(capture.start()).rejects.toMatchObject({ name: 'NotSupportedError' });
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe('a session', () => {
  it('pauses and resumes the recorder', async () => {
    const { capture } = setup();
    const session = await capture.start();
    const recorder = FakeRecorder.instances[0];
    session.pause();
    expect(recorder?.state).toBe('paused');
    session.resume();
    expect(recorder?.state).toBe('recording');
  });

  it('stop() resolves with everything recorded, then the microphone is released and the context closed', async () => {
    const { capture, stream } = setup();
    const session = await capture.start();
    const recorder = FakeRecorder.instances[0];
    recorder?.emitData('slice-1');
    const blob = await session.stop();
    expect(await blob.text()).toBe('slice-1final-chunk');
    expect(blob.type).toBe('audio/webm;codecs=opus');
    expect(stream.track.stopped).toBe(true);
    expect(FakeAudioContext.instances[0]?.closed).toBe(true);
  });

  it('snapshot() flushes the recorder and returns what exists, without stopping', async () => {
    const { capture, stream } = setup();
    const session = await capture.start();
    const recorder = FakeRecorder.instances[0];
    recorder?.emitData('slice-1');
    session.pause();
    const blob = await session.snapshot();
    expect(await blob.text()).toBe('slice-1chunk-from-flush');
    expect(recorder?.state).toBe('paused');
    expect(stream.track.stopped).toBe(false);
  });

  it('release() is safe to call twice and stops each track once', async () => {
    const { capture, stream } = setup();
    const session = await capture.start();
    session.release();
    session.release();
    expect(stream.track.stop).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.instances[0]?.closed).toBe(true);
  });

  it('reads the level from the analyser: silence is 0, a loud signal is near 1', async () => {
    const { capture } = setup();
    const session = await capture.start();
    const analyser = FakeAudioContext.instances[0]?.analyser;
    expect(session.level()).toBe(0);
    if (analyser) analyser.fill = 255;
    expect(session.level()).toBeGreaterThan(0.9);
    if (analyser) analyser.fill = 0;
    expect(session.level()).toBeGreaterThan(0.9);
  });

  it('still records, with level 0, when Web Audio is unavailable', async () => {
    const { capture } = setup({ AudioContext: undefined as never });
    const session = await capture.start();
    expect(session.level()).toBe(0);
    const blob = await session.stop();
    expect(blob.size).toBeGreaterThan(0);
  });

  it('tells a listener when the microphone is taken away, and not after release', async () => {
    const { capture, stream } = setup();
    const session = await capture.start();
    const listener = vi.fn();
    session.onInterrupted(listener);
    stream.track.end();
    expect(listener).toHaveBeenCalledTimes(1);
    session.release();
    stream.track.end();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
