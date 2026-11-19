import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudio } from './voice-test-kit';
import { createVoicePlayer } from './voicePlayer';
import type { MediaSessionLike, VoicePlayer, VoiceTrack } from './voicePlayer';

/**
 * The one global player against a fake `<audio>`. The fake reports
 * `duration = Infinity`, like a recorder's webm: every number the player shows
 * or bounds must come from the track's own `durationMs`.
 */

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

interface Rig {
  readonly player: VoicePlayer;
  readonly audio: FakeAudio;
  readonly played: string[];
  readonly session: {
    metadata: unknown;
    playbackState: string;
    handlers: Map<string, ((details: { seekTime?: number; seekOffset?: number }) => void) | null>;
    positions: { duration: number; position: number; playbackRate: number }[];
  };
  /** Fires the interval the player polls its position with. */
  poll(): void;
}

function rig(withSession = true): Rig {
  const audio = new FakeAudio();
  const played: string[] = [];
  let pollFn: (() => void) | null = null;
  const session: Rig['session'] = {
    metadata: null,
    playbackState: 'none',
    handlers: new Map(),
    positions: [],
  };
  const mediaSession: MediaSessionLike = {
    get metadata() {
      return session.metadata;
    },
    set metadata(value: unknown) {
      session.metadata = value;
    },
    get playbackState() {
      return session.playbackState;
    },
    set playbackState(value: string) {
      session.playbackState = value;
    },
    setActionHandler: (action, handler) => {
      session.handlers.set(action, handler);
    },
    setPositionState: (state) => {
      if (state) session.positions.push(state);
    },
  };
  const player = createVoicePlayer({
    createAudio: () => audio,
    mediaSession: withSession ? mediaSession : null,
    createMetadata: (init) => ({ ...init, kind: 'metadata' }),
    onPlayed: (id) => played.push(id),
    setInterval: (callback) => {
      pollFn = callback;
      return 1;
    },
    clearInterval: () => {
      pollFn = null;
    },
  });
  return { player, audio, played, session, poll: () => pollFn?.() };
}

const track = (id: string, over: Partial<VoiceTrack> = {}): VoiceTrack => ({
  id,
  durationMs: 34_000,
  title: 'Voice message',
  artist: 'An',
  url: `https://cdn.test/${id}.webm`,
  getUrl: () => Promise.resolve(`https://cdn.test/${id}.webm`),
  ...over,
});

let r: Rig;
beforeEach(() => {
  r = rig();
});

describe('play and pause', () => {
  it('toggle plays, then pauses, then resumes the same track', async () => {
    const t = track('a');
    r.player.toggle(t);
    await flush();
    expect(r.audio.src).toBe('https://cdn.test/a.webm');
    expect(r.audio.playCalls).toBe(1);
    expect(r.player.getView('a').status).toBe('playing');

    r.player.toggle(t);
    expect(r.player.getView('a').status).toBe('paused');
    expect(r.audio.pauseCalls).toBeGreaterThan(0);

    r.player.toggle(t);
    await flush();
    expect(r.player.getView('a').status).toBe('playing');
    expect(r.audio.playCalls).toBe(2);
  });

  it('calls play() with no await in between when the URL is already known (inside the tap)', () => {
    r.player.toggle(track('a'));
    // Synchronously, before any microtask has run:
    expect(r.audio.playCalls).toBe(1);
  });

  it('asks for the URL first when it is not known yet', async () => {
    const getUrl = vi.fn(() => Promise.resolve('https://cdn.test/late.webm'));
    r.player.toggle(track('a', { url: null, getUrl }));
    expect(r.audio.playCalls).toBe(0);
    expect(r.player.getView('a').status).toBe('loading');
    await flush();
    expect(getUrl).toHaveBeenCalledWith(false);
    expect(r.audio.src).toBe('https://cdn.test/late.webm');
    expect(r.player.getView('a').status).toBe('playing');
  });

  it('marks the message played when playback actually begins, not for a draft preview', async () => {
    r.player.toggle(track('a'));
    expect(r.played).toEqual([]);
    await flush();
    expect(r.played).toEqual(['a']);
    r.player.toggle(track('draft', { markPlayed: false }));
    await flush();
    expect(r.played).toEqual(['a']);
  });
});

describe('one global player', () => {
  it('starting a second message pauses the first: the first reads idle, the second plays', async () => {
    r.player.toggle(track('a'));
    await flush();
    r.player.toggle(track('b'));
    await flush();
    expect(r.player.getView('a').status).toBe('idle');
    expect(r.player.getView('b').status).toBe('playing');
    expect(r.player.activeId()).toBe('b');
    expect(r.audio.src).toBe('https://cdn.test/b.webm');
  });

  it('a view for a track that is not the active one is one stable idle object', async () => {
    r.player.toggle(track('a'));
    await flush();
    expect(r.player.getView('x')).toBe(r.player.getView('y'));
  });

  it('release() of the active message stops it; releasing another does nothing', async () => {
    r.player.toggle(track('a'));
    await flush();
    r.player.release('other');
    expect(r.player.getView('a').status).toBe('playing');
    r.player.release('a');
    expect(r.player.getView('a').status).toBe('idle');
    expect(r.audio.src).toBe('');
  });
});

describe('position and seeking', () => {
  it('bounds everything by the track duration, never audio.duration (Infinity)', async () => {
    r.player.toggle(track('a'));
    await flush();
    r.audio.currentTime = 12.5;
    r.poll();
    expect(r.player.getView('a').positionMs).toBe(12_500);
    r.audio.currentTime = 9999;
    r.poll();
    expect(r.player.getView('a').positionMs).toBe(34_000);
  });

  it('seek on the active message moves the audio; out-of-range positions clamp', async () => {
    const t = track('a');
    r.player.toggle(t);
    await flush();
    r.player.seek(t, 20_000);
    expect(r.audio.currentTime).toBe(20);
    expect(r.player.getView('a').positionMs).toBe(20_000);
    r.player.seek(t, -5);
    expect(r.player.getView('a').positionMs).toBe(0);
    r.player.seek(t, 99_000);
    expect(r.player.getView('a').positionMs).toBe(34_000);
  });

  it('seek on an idle message starts it from there', async () => {
    r.player.seek(track('a'), 10_000);
    await flush();
    expect(r.audio.currentTime).toBe(10);
    expect(r.player.getView('a')).toMatchObject({ status: 'playing', positionMs: 10_000 });
  });

  it('arrow steps move 5 s and stop at the ends', async () => {
    const t = track('a');
    r.player.toggle(t);
    await flush();
    r.player.step(t, 1);
    expect(r.player.getView('a').positionMs).toBe(5000);
    r.player.step(t, -1);
    r.player.step(t, -1);
    expect(r.player.getView('a').positionMs).toBe(0);
    r.player.seek(t, 33_000);
    r.player.step(t, 1);
    expect(r.player.getView('a').positionMs).toBe(34_000);
  });

  it('applies a seek that arrived before metadata once it loads', async () => {
    r.player.seek(track('a'), 7000);
    await flush();
    r.audio.currentTime = 0; // the element dropped it: no metadata yet
    r.audio.fire('loadedmetadata');
    expect(r.audio.currentTime).toBe(7);
  });
});

describe('speed', () => {
  it('cycles 1x, 1.5x, 2x and applies to the element, and to the next track', async () => {
    r.player.toggle(track('a'));
    await flush();
    expect(r.player.getView('a').speed).toBe(1);
    r.player.cycleSpeed();
    expect(r.audio.playbackRate).toBe(1.5);
    r.player.cycleSpeed();
    expect(r.audio.playbackRate).toBe(2);
    r.player.toggle(track('b'));
    expect(r.audio.playbackRate).toBe(2);
    r.player.cycleSpeed();
    expect(r.player.getView('b').speed).toBe(1);
    expect(r.player.getView('nobody').speed).toBe(1);
  });
});

describe('the autoplay chain', () => {
  it('moves on to next() when a track ends, and ends when next() says nothing', async () => {
    const c = track('c');
    const b = track('b', { next: () => c });
    const a = track('a', { next: () => b });
    r.player.toggle(a);
    await flush();
    r.audio.fire('ended');
    await flush();
    expect(r.player.getView('b').status).toBe('playing');
    expect(r.audio.src).toBe('https://cdn.test/b.webm');
    r.audio.fire('ended');
    await flush();
    expect(r.player.getView('c').status).toBe('playing');
    r.audio.fire('ended');
    await flush();
    expect(r.player.getView('c').status).toBe('idle');
    expect(r.player.activeId()).toBeNull();
  });

  it('a track without next() never chains (the recorder preview)', async () => {
    r.player.toggle(track('draft', { markPlayed: false }));
    await flush();
    r.audio.fire('ended');
    await flush();
    expect(r.player.activeId()).toBeNull();
    expect(r.audio.playCalls).toBe(1);
  });

  it('a chained track whose URL is unknown asks for it when its turn comes', async () => {
    const getUrl = vi.fn(() => Promise.resolve('https://cdn.test/b-late.webm'));
    const b = track('b', { url: null, getUrl });
    r.player.toggle(track('a', { next: () => b }));
    await flush();
    r.audio.fire('ended');
    await flush();
    expect(getUrl).toHaveBeenCalled();
    expect(r.audio.src).toBe('https://cdn.test/b-late.webm');
  });

  it('if the browser refuses the chained play() (no gesture), the play button comes back: paused, not an error', async () => {
    const b = track('b');
    r.player.toggle(track('a', { next: () => b }));
    await flush();
    r.audio.rejectNextPlayWith = 'NotAllowedError';
    r.audio.fire('ended');
    await flush();
    expect(r.player.getView('b').status).toBe('paused');
    // And one tap on it plays.
    r.player.toggle(b);
    await flush();
    expect(r.player.getView('b').status).toBe('playing');
  });
});

describe('failures', () => {
  it('a first play() refused with NotAllowedError shows the play button again', async () => {
    r.audio.rejectNextPlayWith = 'NotAllowedError';
    r.player.toggle(track('a'));
    await flush();
    expect(r.player.getView('a').status).toBe('paused');
  });

  it('any other play() failure is an error state', async () => {
    r.audio.rejectNextPlayWith = 'NotSupportedError';
    r.player.toggle(track('a'));
    await flush();
    expect(r.player.getView('a').status).toBe('error');
  });

  it('an element error asks for a fresh URL once (signed URLs expire), then gives up', async () => {
    const getUrl = vi.fn((refresh: boolean) =>
      Promise.resolve(refresh ? 'https://cdn.test/fresh.webm' : 'https://cdn.test/stale.webm'),
    );
    const t = track('a', { url: 'https://cdn.test/stale.webm', getUrl });
    r.player.toggle(t);
    await flush();
    r.audio.currentTime = 6;
    r.poll();
    r.audio.fire('error');
    await flush();
    expect(getUrl).toHaveBeenCalledWith(true);
    expect(r.audio.src).toBe('https://cdn.test/fresh.webm');
    expect(r.audio.currentTime).toBe(6);
    expect(r.player.getView('a').status).toBe('playing');

    r.audio.fire('error');
    await flush();
    expect(r.player.getView('a').status).toBe('error');
    expect(getUrl).toHaveBeenCalledTimes(1);
  });

  it('a refresh that returns nothing is an error', async () => {
    const t = track('a', { getUrl: () => Promise.resolve(null) });
    r.player.toggle(t);
    await flush();
    r.audio.fire('error');
    await flush();
    expect(r.player.getView('a').status).toBe('error');
  });

  it('ignores the error an element raises when its source is cleared on release', async () => {
    r.player.toggle(track('a'));
    await flush();
    r.player.release('a');
    r.audio.fire('error');
    await flush();
    expect(r.player.getView('a').status).toBe('idle');
  });

  it('follows the OS pausing the audio (a call, a headset button)', async () => {
    r.player.toggle(track('a'));
    await flush();
    r.audio.fire('pause');
    expect(r.player.getView('a').status).toBe('paused');
  });
});

describe('Media Session', () => {
  it('publishes the title and sender, and registers play, pause and seek handlers', async () => {
    r.player.toggle(track('a'));
    await flush();
    expect(r.session.metadata).toMatchObject({ title: 'Voice message', artist: 'An' });
    for (const action of ['play', 'pause', 'seekto', 'seekbackward', 'seekforward']) {
      expect(r.session.handlers.get(action)).toBeTypeOf('function');
    }
    expect(r.session.positions.at(-1)).toMatchObject({ duration: 34, playbackRate: 1 });
  });

  it('the handlers drive the player', async () => {
    const t = track('a');
    r.player.toggle(t);
    await flush();
    r.session.handlers.get('pause')?.({});
    expect(r.player.getView('a').status).toBe('paused');
    r.session.handlers.get('play')?.({});
    await flush();
    expect(r.player.getView('a').status).toBe('playing');
    r.session.handlers.get('seekto')?.({ seekTime: 15 });
    expect(r.player.getView('a').positionMs).toBe(15_000);
    r.session.handlers.get('seekforward')?.({ seekOffset: 10 });
    expect(r.player.getView('a').positionMs).toBe(25_000);
    r.session.handlers.get('seekbackward')?.({});
    expect(r.player.getView('a').positionMs).toBe(20_000);
  });

  it('clears the lock-screen controls when playback ends', async () => {
    r.player.toggle(track('a'));
    await flush();
    r.audio.fire('ended');
    await flush();
    expect(r.session.metadata).toBeNull();
    expect(r.session.handlers.get('play')).toBeNull();
  });

  it('plays without a Media Session at all (an unsupported browser)', async () => {
    const bare = rig(false);
    bare.player.toggle(track('a'));
    await flush();
    expect(bare.player.getView('a').status).toBe('playing');
  });

  it('survives a browser that throws on an unknown action', async () => {
    const player = createVoicePlayer({
      createAudio: () => new FakeAudio(),
      mediaSession: {
        metadata: null,
        setActionHandler: () => {
          throw new Error('unknown action');
        },
      },
      createMetadata: () => ({}),
      onPlayed: () => undefined,
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    player.toggle(track('a'));
    await flush();
    expect(player.getView('a').status).toBe('playing');
  });
});
