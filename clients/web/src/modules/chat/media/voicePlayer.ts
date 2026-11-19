import { VOICE_SEEK_STEP_MS, clampMs, nextSpeed, stepSeek } from '@web/modules/chat/model/voice-media';
import type { VoiceSpeed } from '@web/modules/chat/model/voice-media';
import { playedStore } from './playedStore';

/**
 * The one voice player of the app (FR-5.14, D-166): **one** `<audio>` element,
 * shared by every voice bubble and the recorder's draft preview.
 *
 * Why one: starting a message pauses the one before it for free (there is nothing
 * else playing), the position of a bubble that is not the active one is simply
 * "not playing", and — the reason that matters on a phone — an element that a
 * person has started with a tap may be given its next `src` and `play()`ed again
 * without another tap, which is what lets the autoplay chain move on to the
 * next message on iOS and in WebViews. A second element per bubble would need a
 * gesture each.
 *
 * It owns no React and no message list: a bubble hands it a `VoiceTrack` that says
 * where the audio is, how long it is (**our** `durationMs`, never `audio.duration`,
 * which is `Infinity` for a recorder's webm) and what comes next. It tells
 * subscribers a small `PlayerView` per track id.
 */

export interface VoiceTrack {
  readonly id: string;
  /** From the message's `media.durationMs`. Every bound and every seek is relative to this. */
  readonly durationMs: number;
  /** Media Session title ("Voice message"). */
  readonly title: string;
  /** Media Session artist (the sender's name). */
  readonly artist?: string;
  /** `false` for a track that is not a message (the recorder's draft): it never enters the played set. */
  readonly markPlayed?: boolean;
  /** The playable URL when it is already known — lets `play()` run inside the tap's own gesture. */
  readonly url: string | null;
  /** Asks for a URL; `refresh` forces a new one (a signed view URL expires after two hours). */
  getUrl(refresh: boolean): Promise<string | null>;
  /**
   * The track to play when this one ends, or `null` to stop. Absent means "never chain"
   * (the recorder's draft preview). The caller decides what is next; see `nextUnplayedFromSameSender`.
   */
  next?(): VoiceTrack | null;
}

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface PlayerView {
  readonly status: PlayerStatus;
  readonly positionMs: number;
  readonly speed: VoiceSpeed;
}

/** The slice of `HTMLAudioElement` the player touches — so a test can supply a fake. */
export interface AudioLike {
  src: string;
  currentTime: number;
  playbackRate: number;
  preload?: string;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** The slice of `navigator.mediaSession` used. Every call is wrapped: support is partial everywhere. */
export interface MediaSessionLike {
  metadata: unknown;
  playbackState?: string;
  setActionHandler(
    action: string,
    handler: ((details: { seekTime?: number; seekOffset?: number }) => void) | null,
  ): void;
  setPositionState?(state?: { duration: number; playbackRate: number; position: number }): void;
}

export interface VoicePlayerDeps {
  createAudio(): AudioLike;
  mediaSession: MediaSessionLike | null;
  createMetadata(init: { title: string; artist: string }): unknown;
  /** A message began playing: the unplayed dot goes. */
  onPlayed(id: string): void;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const IDLE = (speed: VoiceSpeed): PlayerView => ({ status: 'idle', positionMs: 0, speed });

/** How often the position is read while playing; `timeupdate` alone is ~4 Hz and makes a waveform stutter. */
const POSITION_POLL_MS = 100;

const isNotAllowed = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'NotAllowedError';

export function createVoicePlayer(deps: VoicePlayerDeps) {
  let audio: AudioLike | null = null;
  let track: VoiceTrack | null = null;
  let status: PlayerStatus = 'idle';
  let positionMs = 0;
  let speed: VoiceSpeed = 1;
  /** Bumped whenever the active track changes or is torn down: a late promise for an older number is dropped. */
  let token = 0;
  let retriedForToken = -1;
  let pendingSeekMs: number | null = null;
  let poll: unknown = null;

  let activeView: PlayerView = IDLE(speed);
  let idleView: PlayerView = IDLE(speed);
  const listeners = new Set<() => void>();

  const publish = (): void => {
    activeView = { status, positionMs, speed };
    idleView = idleView.speed === speed ? idleView : IDLE(speed);
    for (const listener of [...listeners]) listener();
  };

  const stopPoll = (): void => {
    if (poll !== null) deps.clearInterval(poll);
    poll = null;
  };

  const syncPosition = (): void => {
    if (audio === null || track === null) return;
    const next = clampMs(audio.currentTime * 1000, track.durationMs);
    if (next === positionMs) return;
    positionMs = next;
    publish();
  };

  const setPositionState = (): void => {
    const session = deps.mediaSession;
    if (session?.setPositionState === undefined || track === null) return;
    try {
      session.setPositionState({
        duration: track.durationMs / 1000,
        playbackRate: speed,
        position: clampMs(positionMs, track.durationMs) / 1000,
      });
    } catch {
      // A browser that rejects the numbers just shows no scrubber on the lock screen.
    }
  };

  const clearMediaSession = (): void => {
    const session = deps.mediaSession;
    if (session === null) return;
    try {
      session.metadata = null;
      session.playbackState = 'none';
      for (const action of ['play', 'pause', 'seekto', 'seekbackward', 'seekforward']) {
        session.setActionHandler(action, null);
      }
    } catch {
      // Unsupported action names throw in some browsers; there is nothing to undo.
    }
  };

  /** What the lock screen and the headset buttons may do. Registered when a track starts playing. */
  const installMediaSession = (): void => {
    const session = deps.mediaSession;
    if (session === null || track === null) return;
    const handlers: Readonly<Record<string, (details: { seekTime?: number; seekOffset?: number }) => void>> =
      {
        play: () => resume(),
        pause: () => pause(),
        seekto: (details) => {
          if (details.seekTime !== undefined) seekActive(details.seekTime * 1000);
        },
        seekbackward: (details) =>
          seekActive(stepSeek(positionMs, -1, track?.durationMs ?? 0, (details.seekOffset ?? 5) * 1000)),
        seekforward: (details) =>
          seekActive(stepSeek(positionMs, 1, track?.durationMs ?? 0, (details.seekOffset ?? 5) * 1000)),
      };
    try {
      session.metadata = deps.createMetadata({ title: track.title, artist: track.artist ?? '' });
      session.playbackState = 'playing';
    } catch {
      // No MediaMetadata constructor: the handlers below can still work.
    }
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // This browser does not know the action; skip it.
      }
    }
    setPositionState();
  };

  const startPoll = (): void => {
    stopPoll();
    poll = deps.setInterval(syncPosition, POSITION_POLL_MS);
  };

  const teardownAudio = (): void => {
    stopPoll();
    if (audio === null) return;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  };

  const toIdle = (): void => {
    token += 1;
    teardownAudio();
    clearMediaSession();
    track = null;
    status = 'idle';
    positionMs = 0;
    pendingSeekMs = null;
    publish();
  };

  const fail = (): void => {
    stopPoll();
    status = 'error';
    publish();
  };

  const onPlaying = (mine: number): void => {
    if (mine !== token || track === null) return;
    status = 'playing';
    if (track.markPlayed !== false) deps.onPlayed(track.id);
    startPoll();
    installMediaSession();
    publish();
  };

  const attemptPlay = (mine: number): void => {
    const element = audio;
    if (element === null) return;
    let result: Promise<void>;
    try {
      result = element.play();
    } catch {
      fail();
      return;
    }
    result.then(
      () => onPlaying(mine),
      (error: unknown) => {
        if (mine !== token) return;
        stopPoll();
        // Autoplay refused (no gesture yet): show the play button again, not an error.
        status = isNotAllowed(error) ? 'paused' : 'error';
        publish();
      },
    );
  };

  const begin = (url: string, mine: number, atMs: number): void => {
    const element = ensureAudio();
    element.src = url;
    element.playbackRate = speed;
    pendingSeekMs = atMs > 0 ? atMs : null;
    if (atMs > 0) {
      try {
        element.currentTime = atMs / 1000;
      } catch {
        // Metadata is not loaded yet; `loadedmetadata` applies it.
      }
    }
    attemptPlay(mine);
  };

  function startTrack(next: VoiceTrack, atMs: number): void {
    token += 1;
    const mine = token;
    stopPoll();
    audio?.pause();
    track = next;
    status = 'loading';
    positionMs = clampMs(atMs, next.durationMs);
    publish();

    if (next.url !== null) {
      // Straight into `play()` with no `await` in between: it must run inside the tap that asked for it.
      begin(next.url, mine, atMs);
      return;
    }
    void next.getUrl(false).then(
      (url) => {
        if (mine !== token) return;
        if (url === null) fail();
        else begin(url, mine, atMs);
      },
      () => {
        if (mine === token) fail();
      },
    );
  }

  function pause(): void {
    if (track === null || (status !== 'playing' && status !== 'loading')) return;
    token += 1; // a play() still pending must not flip it back to playing
    stopPoll();
    audio?.pause();
    status = 'paused';
    publish();
    setPositionState();
    if (deps.mediaSession !== null) {
      try {
        deps.mediaSession.playbackState = 'paused';
      } catch {
        // Read-only in some embedded browsers.
      }
    }
  }

  function resume(): void {
    if (track === null || status === 'playing' || status === 'loading') return;
    if (audio === null || status === 'error') {
      startTrack(track, positionMs);
      return;
    }
    token += 1;
    status = 'loading';
    publish();
    attemptPlay(token);
  }

  function seekActive(ms: number): void {
    if (track === null || audio === null) return;
    positionMs = clampMs(ms, track.durationMs);
    pendingSeekMs = null;
    try {
      audio.currentTime = positionMs / 1000;
    } catch {
      pendingSeekMs = positionMs;
    }
    publish();
    setPositionState();
  }

  function onEnded(): void {
    const finished = track;
    if (finished === null) return;
    const following = finished.next?.() ?? null;
    if (following !== null) {
      startTrack(following, 0);
      return;
    }
    toIdle();
  }

  function onAudioError(): void {
    if (track === null || audio === null || audio.src === '') return;
    const failing = track;
    const mine = token;
    // An expired signed URL looks exactly like a broken file: ask for a fresh one, once, before giving up.
    if (retriedForToken === mine) {
      fail();
      return;
    }
    retriedForToken = mine;
    const resumeAt = positionMs;
    status = 'loading';
    publish();
    void failing.getUrl(true).then(
      (url) => {
        if (mine !== token) return;
        if (url === null) fail();
        else begin(url, mine, resumeAt);
      },
      () => {
        if (mine === token) fail();
      },
    );
  }

  function ensureAudio(): AudioLike {
    if (audio !== null) return audio;
    const element = deps.createAudio();
    element.preload = 'auto';
    element.addEventListener('timeupdate', syncPosition);
    element.addEventListener('ended', onEnded);
    element.addEventListener('error', onAudioError);
    element.addEventListener('loadedmetadata', () => {
      if (pendingSeekMs === null) return;
      const at = pendingSeekMs;
      pendingSeekMs = null;
      try {
        element.currentTime = at / 1000;
      } catch {
        // Still not seekable (a stream without ranges): play from the start.
      }
    });
    // The OS or another app paused us (a call, a headset button): follow it so the bubble says so.
    element.addEventListener('pause', () => {
      if (status === 'playing') {
        stopPoll();
        status = 'paused';
        publish();
      }
    });
    element.addEventListener('playing', () => {
      if (track !== null && (status === 'paused' || status === 'loading')) onPlaying(token);
    });
    audio = element;
    return element;
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** What `id` should draw. A stable object until something about it changes. */
    getView: (id: string): PlayerView => (track?.id === id ? activeView : idleView),

    /** The id currently loaded, if any — for tests and the thread's own bookkeeping. */
    activeId: (): string | null => track?.id ?? null,

    /** A tap on the play button: play, pause or resume. */
    toggle(next: VoiceTrack): void {
      if (track?.id !== next.id) {
        startTrack(next, 0);
        return;
      }
      if (status === 'playing' || status === 'loading') pause();
      else if (status === 'paused') resume();
      else startTrack(next, 0);
    },

    /** A tap or a drag on the waveform: the active message jumps; an idle one starts from there. */
    seek(next: VoiceTrack, ms: number): void {
      if (track?.id === next.id) seekActive(ms);
      else startTrack(next, ms);
    },

    /** One arrow key on the waveform. */
    step(next: VoiceTrack, direction: -1 | 1): void {
      const from = track?.id === next.id ? positionMs : 0;
      const to = stepSeek(from, direction, next.durationMs, VOICE_SEEK_STEP_MS);
      if (track?.id === next.id) seekActive(to);
      else if (direction === 1) startTrack(next, to);
    },

    /** The speed chip: 1x, 1.5x, 2x, applied to whatever is playing now and to the next. */
    cycleSpeed(): void {
      speed = nextSpeed(speed);
      if (audio !== null) audio.playbackRate = speed;
      publish();
      setPositionState();
    },

    /** The bubble is leaving the screen: if it is the one playing, stop. */
    release(id: string): void {
      if (track?.id === id) toIdle();
    },

    /** For tests: drop everything, including listeners on the audio element. */
    dispose(): void {
      toIdle();
      listeners.clear();
      audio = null;
    },
  };
}

export type VoicePlayer = ReturnType<typeof createVoicePlayer>;

function browserDeps(): VoicePlayerDeps {
  const g = globalThis as {
    navigator?: { mediaSession?: MediaSessionLike };
    MediaMetadata?: new (init: { title: string; artist: string }) => unknown;
  };
  return {
    createAudio: () => new Audio() as unknown as AudioLike,
    mediaSession: g.navigator?.mediaSession ?? null,
    createMetadata: (init) => {
      if (g.MediaMetadata === undefined) throw new Error('media metadata is not available');
      return new g.MediaMetadata(init);
    },
    onPlayed: (id) => playedStore.mark(id),
    setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
    clearInterval: (handle) => globalThis.clearInterval(handle as number),
  };
}

/** The app's one player. Created on first use, so importing this file touches no browser API. */
let shared: VoicePlayer | null = null;
export function getVoicePlayer(): VoicePlayer {
  shared ??= createVoicePlayer(browserDeps());
  return shared;
}
