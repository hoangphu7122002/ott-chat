// @vitest-environment happy-dom
import { Fragment, act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import { FakeAudio } from '@web/modules/chat/media/voice-test-kit';
import { PLAYED_STORAGE_KEY } from '@web/modules/chat/media/playedStore';
import { getVoicePlayer } from '@web/modules/chat/media/voicePlayer';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { MessageAttachment } from './MessageAttachment';

/**
 * The voice bubble as a person meets it: the play button, the seek bar's role and
 * keys, one player for the whole thread, the unplayed dot, the autoplay chain, and
 * a retracted or unknown message. The audio element is a fake; what a real
 * `<audio>` does with a webm, and a real lock screen with Media Session, is a
 * manual check.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ME = 'u-me';
const AN = 'u-an';
const BINH = 'u-binh';
const CONV = 'c1';

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({ status: 'signedIn', user: { id: 'u-me', email: 'me@x.test', displayName: 'Me' } }),
}));

const getMediaViewUrl = vi.fn((_conversationId: string, key: string) =>
  Promise.resolve({ ok: true as const, value: { url: `https://cdn.test/${key}.webm`, expiresAt: 'later' } }),
);
// One object, like the real hook: an effect keyed on the service must not see a new one every render.
const chatService = { getMediaViewUrl };
vi.mock('@web/modules/chat/hooks/useChatService', () => ({ useChatService: () => chatService }));

const audios: FakeAudio[] = [];
vi.stubGlobal(
  'Audio',
  class {
    constructor() {
      const audio = new FakeAudio();
      audios.push(audio);
      return audio;
    }
  },
);
const audio = (): FakeAudio => {
  const first = audios.at(-1);
  if (!first) throw new Error('nothing has played yet');
  return first;
};

let seq = 0;
function voice(id: string, over: Partial<SentMessage> = {}): SentMessage {
  seq += 1;
  return {
    status: 'sent',
    id,
    conversationId: CONV,
    senderId: AN,
    senderDisplayName: 'An',
    kind: 'audio',
    body: '',
    clientMsgId: `cm-${id}`,
    seq,
    createdAt: '2026-11-19T10:00:00.000Z',
    media: {
      key: `k-${id}`,
      contentType: 'audio/webm',
      sizeBytes: 5000,
      durationMs: 34_000,
      peaks: new Array<number>(48).fill(120),
    },
    ...over,
  };
}

let container: HTMLElement;
let root: Root;

async function render(...messages: ChatMessage[]): Promise<void> {
  await act(async () => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: createElement(
          Fragment,
          null,
          ...messages.map((message) =>
            createElement(MessageAttachment, {
              key: message.status === 'sent' ? message.id : message.clientMsgId,
              message,
              isMine: message.senderId === ME,
            }),
          ),
        ),
      }),
    );
  });
}

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};

const players = (): HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>('[data-testid="voice-player"]'),
];
const playButton = (index = 0): HTMLButtonElement => {
  const button = players()[index]?.querySelector('button');
  if (!button) throw new Error('no play button');
  return button;
};
const slider = (index = 0): HTMLElement => {
  const el = players()[index]?.querySelector<HTMLElement>('[role="slider"]');
  if (!el) throw new Error('no slider');
  return el;
};
const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
};
const key = async (el: HTMLElement, name: string): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });
  await settle();
};
const label = (el: Element): string | null => el.getAttribute('aria-label');

beforeEach(() => {
  audios.length = 0;
  getMediaViewUrl.mockClear();
  window.localStorage.clear();
  window.dispatchEvent(new StorageEvent('storage', { key: PLAYED_STORAGE_KEY }));
  useMessagesStore.getState().reset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  getVoicePlayer().dispose();
  container.remove();
});

describe('the bubble', () => {
  it('shows a play button named with the length, the total time, and a slider with its value text', async () => {
    await render(voice('v1', { senderId: ME }));
    await settle();
    expect(label(playButton())).toBe('Play voice message, 0:34');
    expect(container.querySelector('[data-testid="voice-time"]')?.textContent).toBe('0:34');
    const bar = slider();
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('34');
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
    expect(bar.getAttribute('aria-valuetext')).toBe('0:00 of 0:34');
    expect(bar.getAttribute('aria-label')).toBe('Voice message position');
  });

  it('draws 40 flat bars when the message has no peaks (an old or damaged one), and still plays', async () => {
    const { media, ...rest } = voice('v1');
    await render({ ...rest, media: { ...media!, peaks: undefined } } as unknown as SentMessage);
    expect(slider().querySelectorAll('span')).toHaveLength(40);
  });

  it('uses the view URL the service gave for the key', async () => {
    await render(voice('v1'));
    await settle();
    expect(getMediaViewUrl).toHaveBeenCalledWith(CONV, 'k-v1');
    await click(playButton());
    expect(audio().src).toBe('https://cdn.test/k-v1.webm');
  });
});

describe('play, pause and seek', () => {
  it('play starts the audio inside the click, the button becomes Pause, time becomes what is left', async () => {
    await render(voice('v1'));
    await settle();
    await click(playButton());
    expect(audio().playCalls).toBe(1);
    expect(label(playButton())).toBe('Pause voice message');
    audio().currentTime = 12;
    await act(async () => {
      audio().fire('timeupdate');
    });
    expect(container.querySelector('[data-testid="voice-time"]')?.textContent).toBe('0:22');
    expect(slider().getAttribute('aria-valuetext')).toBe('0:12 of 0:34');
    expect(slider().getAttribute('aria-valuenow')).toBe('12');
    await click(playButton());
    expect(label(playButton())).toBe('Play voice message, 0:34');
  });

  it('Space on the seek bar toggles; arrows move 5 s; Home and End jump', async () => {
    await render(voice('v1'));
    await settle();
    await key(slider(), ' ');
    expect(audio().playCalls).toBe(1);
    await key(slider(), 'ArrowRight');
    expect(slider().getAttribute('aria-valuenow')).toBe('5');
    expect(audio().currentTime).toBe(5);
    await key(slider(), 'ArrowRight');
    await key(slider(), 'ArrowLeft');
    expect(slider().getAttribute('aria-valuenow')).toBe('5');
    await key(slider(), 'End');
    expect(slider().getAttribute('aria-valuenow')).toBe('34');
    await key(slider(), 'Home');
    expect(slider().getAttribute('aria-valuenow')).toBe('0');
    await key(slider(), ' ');
    expect(label(playButton())).toBe('Play voice message, 0:34');
  });

  it('a tap on the waveform seeks to that fraction of the message', async () => {
    await render(voice('v1'));
    await settle();
    await click(playButton());
    const bar = slider();
    bar.getBoundingClientRect = () => ({
      left: 100,
      width: 200,
      top: 0,
      height: 32,
      right: 300,
      bottom: 32,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    });
    await act(async () => {
      bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 200, pointerId: 1 }));
      bar.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 200, pointerId: 1 }));
    });
    expect(audio().currentTime).toBe(17);
  });

  it('a drag only commits on release', async () => {
    await render(voice('v1'));
    await settle();
    await click(playButton());
    const bar = slider();
    bar.getBoundingClientRect = () => ({
      left: 0,
      width: 100,
      top: 0,
      height: 32,
      right: 100,
      bottom: 32,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    await act(async () => {
      bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, pointerId: 1 }));
      bar.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 50, pointerId: 1 }));
    });
    expect(audio().currentTime).toBe(0);
    expect(bar.getAttribute('aria-valuenow')).toBe('17');
    await act(async () => {
      bar.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 90, pointerId: 1 }));
    });
    expect(audio().currentTime).toBeCloseTo(30.6, 5);
  });

  it('shows the play button again, with no error, when the browser refuses play()', async () => {
    await render(voice('v1'));
    await settle();
    // The element is created on first play; refuse that one.
    const original = FakeAudio.prototype.play;
    FakeAudio.prototype.play = function (this: FakeAudio) {
      this.rejectNextPlayWith = 'NotAllowedError';
      FakeAudio.prototype.play = original;
      return original.call(this);
    };
    await click(playButton());
    expect(label(playButton())).toBe('Play voice message, 0:34');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

describe('speed chip', () => {
  it('appears only after the first play, and cycles 1x, 1.5x, 2x', async () => {
    await render(voice('v1'));
    await settle();
    expect(players()[0]?.querySelectorAll('button')).toHaveLength(1);
    await click(playButton());
    const chip = players()[0]?.querySelectorAll('button')[1];
    expect(chip?.textContent).toBe('1x');
    expect(chip?.getAttribute('aria-label')).toBe('Playback speed 1x. Tap to change.');
    await click(chip as HTMLElement);
    expect(players()[0]?.querySelectorAll('button')[1]?.textContent).toBe('1.5x');
    expect(audio().playbackRate).toBe(1.5);
    await click(players()[0]?.querySelectorAll('button')[1] as HTMLElement);
    expect(players()[0]?.querySelectorAll('button')[1]?.textContent).toBe('2x');
  });
});

describe('one global player', () => {
  it('starting the second message pauses the first (its button says Play again)', async () => {
    await render(voice('v1'), voice('v2'));
    await settle();
    await click(playButton(0));
    expect(label(playButton(0))).toBe('Pause voice message');
    await click(playButton(1));
    expect(label(playButton(1))).toBe('Pause voice message');
    expect(label(playButton(0))).toBe('Play voice message, 0:34');
    expect(audios).toHaveLength(1); // one element for the whole thread
  });

  it('a bubble that leaves while it plays stops the audio (unmount releases)', async () => {
    await render(voice('v1'));
    await settle();
    await click(playButton());
    expect(getVoicePlayer().activeId()).toBe('v1');
    await render();
    expect(getVoicePlayer().activeId()).toBeNull();
    expect(audio().src).toBe('');
  });
});

describe('the unplayed dot', () => {
  const dot = (): Element | null => container.querySelector('[data-testid="voice-unplayed"]');

  it('shows on a message from someone else, never on your own', async () => {
    await render(voice('mine', { senderId: ME }), voice('theirs'));
    await settle();
    expect(players()[0]?.querySelector('[data-testid="voice-unplayed"]')).toBeNull();
    expect(players()[1]?.querySelector('[data-testid="voice-unplayed"]')).not.toBeNull();
    expect(players()[1]?.textContent).toContain('Unplayed');
  });

  it('goes away when played, and stays gone after a reload (it is in localStorage under one key)', async () => {
    await render(voice('theirs'));
    await settle();
    expect(dot()).not.toBeNull();
    await click(playButton());
    expect(dot()).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(PLAYED_STORAGE_KEY) ?? '[]')).toEqual(['theirs']);

    // "Reload": the in-memory cache is dropped, and storage is the truth.
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: PLAYED_STORAGE_KEY }));
    });
    await render(voice('theirs'));
    await settle();
    expect(dot()).toBeNull();
  });
});

describe('the autoplay chain', () => {
  const thread = (...messages: SentMessage[]): void => {
    useMessagesStore.getState().mergeMessages(CONV, messages);
  };

  it('plays the next unplayed voice message from the same sender when one ends, and stops at the end of the run', async () => {
    const a = voice('a');
    const b = voice('b');
    const c = voice('c');
    thread(a, b, c);
    await render(a, b, c);
    await settle();

    await click(playButton(0));
    expect(getVoicePlayer().activeId()).toBe('a');
    await act(async () => audio().fire('ended'));
    await settle();
    expect(getVoicePlayer().activeId()).toBe('b');
    expect(audio().src).toBe('https://cdn.test/k-b.webm');
    await act(async () => audio().fire('ended'));
    await settle();
    expect(getVoicePlayer().activeId()).toBe('c');
    await act(async () => audio().fire('ended'));
    await settle();
    expect(getVoicePlayer().activeId()).toBeNull();
  });

  it('stops at a text message, another sender, and an already-played message', async () => {
    const text = (id: string): SentMessage =>
      voice(id, { kind: 'text', body: 'hi', media: undefined as never });
    const a = voice('a');
    thread(a, text('t'), voice('after-text'));
    await render(a);
    await settle();
    await click(playButton(0));
    await act(async () => audio().fire('ended'));
    await settle();
    expect(getVoicePlayer().activeId()).toBeNull();

    const c = voice('c');
    thread(c, voice('d', { senderId: BINH }));
    await render(c);
    await settle();
    await click(playButton(0));
    await act(async () => audio().fire('ended'));
    await settle();
    expect(getVoicePlayer().activeId()).toBeNull();

    const e = voice('e');
    const f = voice('f');
    thread(e, f);
    window.localStorage.setItem(PLAYED_STORAGE_KEY, JSON.stringify(['f']));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: PLAYED_STORAGE_KEY }));
    });
    await render(e);
    await settle();
    await click(playButton(0));
    await act(async () => audio().fire('ended'));
    await settle();
    expect(getVoicePlayer().activeId()).toBeNull();
  });

  it('does not start playing anything by itself: nothing plays until the person taps', async () => {
    const a = voice('a');
    const b = voice('b');
    thread(a, b);
    await render(a, b);
    await settle();
    expect(audios).toHaveLength(0);
    expect(getVoicePlayer().activeId()).toBeNull();
  });
});

describe('what is not playable', () => {
  it('a retracted voice message renders no player and does not throw', async () => {
    await render(voice('gone', { retractedAt: '2026-11-19T11:00:00.000Z', body: '' }));
    await settle();
    expect(players()).toHaveLength(0);
    expect(container.querySelector('[role="slider"]')).toBeNull();
    expect(getMediaViewUrl).not.toHaveBeenCalled();
  });

  it('a voice message still sending draws its waveform, disabled', async () => {
    const sending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'cm-new',
      conversationId: CONV,
      senderId: ME,
      kind: 'audio',
      body: '',
      createdAt: '2026-11-19T10:00:00.000Z',
      media: {
        key: 'k',
        contentType: 'audio/webm',
        sizeBytes: 1,
        durationMs: 4000,
        peaks: new Array<number>(48).fill(80),
      },
    };
    await render(sending);
    await settle();
    expect(players()).toHaveLength(1);
    expect(playButton().disabled).toBe(true);
    expect(label(playButton())).toBe('Voice message, sending');
    expect(slider().getAttribute('aria-disabled')).toBe('true');
    expect(getMediaViewUrl).not.toHaveBeenCalled();
  });

  it('a voice message whose send failed is not described as "sending"', async () => {
    const media = { key: 'k', contentType: 'audio/webm', sizeBytes: 1, durationMs: 4000 };
    const failed: ChatMessage = {
      status: 'sending',
      clientMsgId: 'cm-failed',
      conversationId: CONV,
      senderId: ME,
      kind: 'audio',
      body: '',
      createdAt: '2026-11-19T10:00:00.000Z',
      media,
      failed: { request: { kind: 'audio', body: '', clientMsgId: 'cm-failed', media } },
    };
    await render(failed);
    await settle();
    expect(label(playButton())).toBe('Voice message');
    expect(playButton().disabled).toBe(true);
  });

  it('a kind this build does not know shows one neutral line instead of an empty bubble', async () => {
    await render(voice('future', { kind: 'hologram' as never, media: undefined as never }));
    await settle();
    expect(container.textContent).toContain('This message type is not supported in your version of the app.');
    expect(players()).toHaveLength(0);
  });

  it('an audio message with no media block renders nothing and does not throw', async () => {
    await render(voice('broken', { media: undefined as never }));
    await settle();
    expect(players()).toHaveLength(0);
  });
});

describe('Vietnamese', () => {
  it('speaks Vietnamese', async () => {
    await act(async () => {
      root.render(
        createElement(I18nProvider, {
          initialLocale: 'vi',
          children: createElement(MessageAttachment, { message: voice('v1'), isMine: false }),
        }),
      );
    });
    await settle();
    expect(label(playButton())).toBe('Phát tin nhắn thoại, 0:34');
    expect(slider().getAttribute('aria-valuetext')).toBe('0:00 trên 0:34');
  });
});
