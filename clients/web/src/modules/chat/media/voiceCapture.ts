import { VOICE_AUDIO_BITS_PER_SECOND, pickRecorderMime } from '@web/modules/chat/model/voice-media';

/**
 * The browser end of a voice recording: the microphone, `MediaRecorder` and a
 * Web Audio `AnalyserNode` for live levels, behind one small interface so the
 * controller above it never touches a browser global and a test drives it with
 * fakes.
 *
 * What it promises, and what no automated test can prove (see the manual list in
 * the release notes): `getUserMedia` is called only inside `start()`, so nothing
 * asks for the microphone until the person taps; every track is stopped and the
 * `AudioContext` closed on `stop()`/`release()`, so the browser's red "recording"
 * dot goes away the moment the take ends. Real `MediaRecorder` output, iOS
 * background behaviour and a WebView's permission prompt are only provable on a device.
 */

export interface VoiceCaptureSession {
  /** What the recorder actually writes, parameters included (`audio/webm;codecs=opus`). */
  readonly mimeType: string;
  pause(): void;
  resume(): void;
  /** Finishes the file and releases the microphone. Resolves with everything recorded. */
  stop(): Promise<Blob>;
  /** Everything recorded so far, without stopping — for the preview while paused. */
  snapshot(): Promise<Blob>;
  /** The current input level, 0..1 (a peak, eased so quiet speech still moves the bars). */
  level(): number;
  /** The microphone was taken away (device unplugged, a call grabbed it). Returns an unsubscribe. */
  onInterrupted(listener: () => void): () => void;
  /** Stops the tracks and closes the audio context. Safe to call twice. */
  release(): void;
}

export interface VoiceCapture {
  /** `MediaRecorder` + `getUserMedia` exist and one of the preferred containers is writable. */
  isSupported(): boolean;
  /** Asks for the microphone (this is the prompt) and starts recording. Rejects with the browser's own error. */
  start(): Promise<VoiceCaptureSession>;
}

/** The browser objects capture needs, injectable so a test can supply fakes. */
export interface VoiceCaptureEnv {
  readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  readonly MediaRecorder?: typeof MediaRecorder;
  readonly AudioContext?: typeof AudioContext;
}

const browserEnv = (): VoiceCaptureEnv => {
  const g = globalThis as {
    navigator?: { mediaDevices?: MediaDevices };
    MediaRecorder?: typeof MediaRecorder;
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const devices = g.navigator?.mediaDevices;
  return {
    ...(devices?.getUserMedia === undefined
      ? {}
      : { getUserMedia: (constraints) => devices.getUserMedia(constraints) }),
    ...(g.MediaRecorder === undefined ? {} : { MediaRecorder: g.MediaRecorder }),
    ...((g.AudioContext ?? g.webkitAudioContext) === undefined
      ? {}
      : { AudioContext: (g.AudioContext ?? g.webkitAudioContext) as typeof AudioContext }),
  };
};

/** A `DOMException`-shaped error, so the state machine can map it by name. */
function namedError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

export function createBrowserVoiceCapture(
  env: VoiceCaptureEnv | (() => VoiceCaptureEnv) = browserEnv,
): VoiceCapture {
  const read = (): VoiceCaptureEnv => (typeof env === 'function' ? env() : env);

  const mimeFor = (e: VoiceCaptureEnv): string | undefined =>
    e.MediaRecorder === undefined
      ? undefined
      : pickRecorderMime((mime) => e.MediaRecorder?.isTypeSupported?.(mime) ?? false);

  return {
    isSupported() {
      const e = read();
      return e.getUserMedia !== undefined && e.MediaRecorder !== undefined && mimeFor(e) !== undefined;
    },

    async start() {
      const e = read();
      const Recorder = e.MediaRecorder;
      const mime = mimeFor(e);
      if (e.getUserMedia === undefined || Recorder === undefined || mime === undefined) {
        throw namedError('NotSupportedError', 'voice recording is not supported here');
      }

      const stream = await e.getUserMedia({ audio: true });
      const stopTracks = (): void => {
        for (const track of stream.getTracks()) track.stop();
      };

      let recorder: MediaRecorder;
      try {
        recorder = new Recorder(stream, { mimeType: mime, audioBitsPerSecond: VOICE_AUDIO_BITS_PER_SECOND });
      } catch (cause) {
        stopTracks();
        throw namedError(
          'NotSupportedError',
          cause instanceof Error ? cause.message : 'media recorder refused',
        );
      }

      // Live levels. Optional: without Web Audio the bars stay flat and the take is still good.
      let context: AudioContext | undefined;
      let analyser: AnalyserNode | undefined;
      let samples: Uint8Array<ArrayBuffer> | undefined;
      try {
        if (e.AudioContext !== undefined) {
          context = new e.AudioContext();
          analyser = context.createAnalyser();
          analyser.fftSize = 256;
          samples = new Uint8Array(analyser.fftSize);
          // Not connected to `destination`: the microphone must never play back through the speaker.
          context.createMediaStreamSource(stream).connect(analyser);
          void context.resume?.();
        }
      } catch {
        context = undefined;
        analyser = undefined;
      }

      const chunks: Blob[] = [];
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      const blobOfChunks = (): Blob => new Blob(chunks, { type: recorder.mimeType || mime });

      let released = false;
      const release = (): void => {
        if (released) return;
        released = true;
        stopTracks();
        recorder.ondataavailable = null;
        void context?.close().catch(() => undefined);
      };

      const interruptions = new Set<() => void>();
      const onEnded = (): void => {
        if (released) return;
        for (const listener of [...interruptions]) listener();
      };
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', onEnded);

      // One-second slices, so what has been recorded is in `chunks` and a paused preview needs only a flush.
      recorder.start(1000);

      return {
        mimeType: recorder.mimeType || mime,

        pause: () => {
          if (recorder.state === 'recording') recorder.pause();
        },
        resume: () => {
          if (recorder.state === 'paused') recorder.resume();
        },

        stop: () =>
          new Promise<Blob>((resolve) => {
            if (recorder.state === 'inactive') {
              release();
              resolve(blobOfChunks());
              return;
            }
            recorder.onstop = () => {
              release();
              resolve(blobOfChunks());
            };
            recorder.stop();
          }),

        snapshot: () =>
          new Promise<Blob>((resolve) => {
            if (recorder.state === 'inactive') {
              resolve(blobOfChunks());
              return;
            }
            // `requestData()` flushes into `ondataavailable`; wait for it, but never hang the UI on it.
            let done = false;
            const finish = (): void => {
              if (done) return;
              done = true;
              recorder.removeEventListener('dataavailable', finish);
              resolve(blobOfChunks());
            };
            recorder.addEventListener('dataavailable', finish);
            setTimeout(finish, 1500);
            recorder.requestData();
          }),

        level: () => {
          if (analyser === undefined || samples === undefined) return 0;
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128) / 128);
          // sqrt: speech sits at 0.05–0.3 of full scale; this spreads it across the bar.
          return Math.min(1, Math.sqrt(peak));
        },

        onInterrupted: (listener) => {
          interruptions.add(listener);
          return () => interruptions.delete(listener);
        },

        release,
      };
    },
  };
}
