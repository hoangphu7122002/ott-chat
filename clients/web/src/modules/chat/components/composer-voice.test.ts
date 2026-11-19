// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaDto, SendMessageRequest } from '@chat/contract/api/message';
import { I18nProvider } from '@web/shared/i18n';
import { createFakeCapture } from '@web/modules/chat/media/voice-test-kit';
import type { FakeCaptureControls } from '@web/modules/chat/media/voice-test-kit';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useEditStore } from '@web/stores/editStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReplyStore } from '@web/stores/replyStore';
import { Composer } from './Composer';

/**
 * The mic button in the composer: it appears with an empty box, asks for nothing
 * until it is tapped, loads the recorder lazily, sends a `kind: 'audio'` message
 * with an empty body and the `media` block, and its press-and-hold shortcut. The
 * recorder underneath is a fake microphone; the real one is a manual check.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({ status: 'signedIn', user: { id: 'u-me', email: 'me@x.test', displayName: 'Me' } }),
}));

const chatService = {
  editMessage: vi.fn(),
  listConversations: vi.fn(async () => ({ ok: true, value: [] })),
  getMediaUploadUrl: vi.fn(),
};
vi.mock('@web/modules/chat/hooks/useChatService', () => ({ useChatService: () => chatService }));

let conversationId = 'c-direct';
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useParams: () => ({ conversationId }) }),
  Link: ({ children }: { children?: unknown }) => children,
}));

const MEDIA: MediaDto = {
  key: 'uploads/u-me/voice-1',
  contentType: 'audio/webm',
  sizeBytes: 900,
  durationMs: 2500,
  peaks: new Array<number>(48).fill(60),
};
let capture: FakeCaptureControls;
vi.mock('@web/modules/chat/media/voiceCapture', () => ({
  createBrowserVoiceCapture: () => capture.capture,
}));
const uploadVoice = vi.fn();
vi.mock('@web/modules/chat/media/attachVoice', () => ({
  uploadVoice: (...args: unknown[]) => uploadVoice(...args),
}));

// Resolved once up front, so React.lazy finds the chunk in the module cache.
await import('./VoiceRecorderPanel');

let container: HTMLElement;
let root: Root;

async function render(): Promise<void> {
  await act(async () => {
    root.render(
      createElement(I18nProvider, { initialLocale: 'en', children: createElement(Composer, { onSend }) }),
    );
  });
}
const onSend = vi.fn<(request: SendMessageRequest) => void>();

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await flush();
};
const textbox = (): HTMLTextAreaElement => {
  const el = container.querySelector('textarea');
  if (!el) throw new Error('no textarea');
  return el;
};
const mic = (): HTMLButtonElement | null =>
  container.querySelector<HTMLButtonElement>('button[aria-label="Record a voice message"]');
const byLabel = (label: string): HTMLButtonElement => {
  const el = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!el) throw new Error(`no button ${label}`);
  return el;
};
const click = async (el: Element): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
};
const type = async (value: string): Promise<void> => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(textbox(), value);
    textbox().dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const bar = (): Element | null => container.querySelector('[data-testid="voice-recorder"]');
const notice = (): string =>
  [...container.querySelectorAll('[role="status"]')].map((el) => el.textContent).join('|');
const formHidden = (): boolean => container.querySelector('form')?.className.includes('hidden') ?? false;

function touch(type: string, init: { x?: number; y?: number } = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 7,
    pointerType: 'touch',
    button: 0,
    clientX: init.x ?? 100,
    clientY: init.y ?? 100,
  });
}
const fireWindow = async (event: Event): Promise<void> => {
  await act(async () => {
    window.dispatchEvent(event);
  });
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'],
  });
  conversationId = 'c-direct';
  capture = createFakeCapture();
  onSend.mockReset();
  uploadVoice.mockReset();
  uploadVoice.mockResolvedValue({ ok: true, media: MEDIA });
  window.localStorage.clear();
  useConversationsStore.setState({ conversations: [], loaded: true });
  useMessagesStore.getState().reset();
  useEditStore.setState({ editingByConversation: {} });
  useReplyStore.setState({ draftByConversation: {} });
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:fake/${(n += 1)}`);
  URL.revokeObjectURL = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('the mic button', () => {
  it('is there next to send while the box is empty, hidden while there is text, back when it is cleared', async () => {
    await render();
    expect(mic()).not.toBeNull();
    expect(container.querySelector('button[aria-label="Send"]')).not.toBeNull();
    await type('hello');
    expect(mic()).toBeNull();
    await type('');
    expect(mic()).not.toBeNull();
  });

  it('asks for nothing until it is tapped: not on render, not on hover or focus', async () => {
    await render();
    await act(async () => {
      mic()?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
      mic()?.focus();
    });
    await flush();
    expect(capture.start).not.toHaveBeenCalled();
    expect(bar()).toBeNull();
  });

  it('is a 44 px target with an accessible name', async () => {
    await render();
    expect(mic()?.className).toContain('tap-target');
    expect(mic()?.getAttribute('title')).toBe('Record a voice message');
  });
});

describe('tap to record', () => {
  it('opens the recording bar in place of the composer row, and only then asks for the microphone', async () => {
    await render();
    await click(mic()!);
    expect(capture.start).toHaveBeenCalledTimes(1);
    expect(bar()).not.toBeNull();
    expect(formHidden()).toBe(true);
  });

  it('send: an audio message with an empty body and the media block, then the composer returns', async () => {
    await render();
    await click(mic()!);
    await advance(2500);
    await click(byLabel('Send voice message'));
    await flush();

    expect(onSend).toHaveBeenCalledTimes(1);
    const request = onSend.mock.calls[0]?.[0];
    expect(request).toMatchObject({ kind: 'audio', body: '', media: MEDIA });
    expect(request?.clientMsgId).toMatch(/[0-9a-f-]{36}/);
    expect(request).not.toHaveProperty('replyToMessageId');

    expect(bar()).toBeNull();
    expect(formHidden()).toBe(false);
    expect(notice()).toContain('Voice message sent');
    expect(document.activeElement).toBe(mic());
    // The recording was uploaded for THIS conversation.
    expect(uploadVoice.mock.calls[0]?.[1]).toBe('c-direct');
  });

  it('cancel brings the composer back and says so', async () => {
    await render();
    await click(mic()!);
    await advance(2500);
    await click(byLabel('Delete recording'));
    expect(bar()).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    expect(notice()).toContain('Recording cancelled');
  });

  it('a take under a second leaves the composer as it was, with nothing said and nothing sent', async () => {
    await render();
    await click(mic()!);
    await advance(300);
    await click(byLabel('Stop and review'));
    expect(bar()).toBeNull();
    expect(formHidden()).toBe(false);
    expect(onSend).not.toHaveBeenCalled();
    expect(notice()).toBe('');
  });

  it('a voice message answers the message being replied to, and clears the reply', async () => {
    useReplyStore.getState().setReply('c-direct', 'm-original');
    await render();
    await click(mic()!);
    await advance(2500);
    await click(byLabel('Send voice message'));
    expect(onSend.mock.calls[0]?.[0]).toMatchObject({ kind: 'audio', replyToMessageId: 'm-original' });
    expect(useReplyStore.getState().draftByConversation['c-direct']).toBeUndefined();
  });

  it('a block (no microphone) is shown in the bar and Close returns to the composer', async () => {
    capture.rejectWith = 'NotFoundError';
    await render();
    await click(mic()!);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('No microphone found');
    await click(byLabel('Close'));
    expect(bar()).toBeNull();
    expect(formHidden()).toBe(false);
  });

  it('switching conversation under the composer drops the take and releases the microphone', async () => {
    await render();
    await click(mic()!);
    await advance(2500);
    conversationId = 'c-other';
    await render();
    expect(bar()).toBeNull();
    expect(capture.sessions[0]?.spies.release).toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a recording uploaded just before the person switched thread still goes to the thread it was made in', async () => {
    let finish: (value: unknown) => void = () => undefined;
    uploadVoice.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    await click(mic()!);
    await advance(2500);
    await click(byLabel('Send voice message'));
    conversationId = 'c-other';
    await render();
    expect(uploadVoice.mock.calls[0]?.[1]).toBe('c-direct');
    await act(async () => finish({ ok: true, media: MEDIA }));
    await flush();
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});

describe('press and hold (touch only)', () => {
  const press = async (): Promise<void> => {
    await act(async () => {
      mic()?.dispatchEvent(touch('pointerdown'));
    });
  };

  it('a quick touch is a tap: one hands-free take, and the click that follows does not start a second', async () => {
    await render();
    await press();
    await advance(100);
    await fireWindow(touch('pointerup'));
    expect(bar()).not.toBeNull();
    expect(capture.start).toHaveBeenCalledTimes(1);
    await click(mic() ?? container); // the synthesized click (the button is hidden behind the bar, but may still receive it)
    expect(capture.start).toHaveBeenCalledTimes(1);
  });

  it('holding starts recording after 300 ms, with a hint; releasing sends', async () => {
    await render();
    await press();
    await advance(299);
    expect(bar()).toBeNull();
    await advance(2);
    expect(bar()).not.toBeNull();
    expect(capture.start).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Release to send · slide left to cancel · slide up to lock');

    await advance(2500);
    await fireWindow(touch('pointerup'));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toMatchObject({ kind: 'audio' });
  });

  it('sliding left while holding cancels, with a hint on the way', async () => {
    await render();
    await press();
    await advance(400);
    await advance(1500);
    await fireWindow(touch('pointermove', { x: 50 }));
    expect(container.textContent).toContain('Release to cancel');
    await fireWindow(touch('pointermove', { x: 10 }));
    expect(bar()).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    expect(notice()).toContain('Recording cancelled');
    // The release that follows does nothing more.
    await fireWindow(touch('pointerup', { x: 10 }));
    expect(onSend).not.toHaveBeenCalled();
  });

  it('sliding up locks: the take goes on hands-free and the release no longer sends', async () => {
    await render();
    await press();
    await advance(400);
    await advance(1500);
    await fireWindow(touch('pointermove', { y: 10 }));
    await fireWindow(touch('pointerup', { y: 10 }));
    expect(bar()).not.toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    // Hands-free: the buttons are the controls now.
    await click(byLabel('Send voice message'));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('a touch that scrolls before the hold time starts nothing', async () => {
    await render();
    await press();
    await advance(100);
    await fireWindow(touch('pointermove', { y: 160 }));
    await advance(500);
    expect(bar()).toBeNull();
    expect(capture.start).not.toHaveBeenCalled();
  });

  it('the browser taking the touch away while holding keeps the take, hands-free (nothing is lost)', async () => {
    await render();
    await press();
    await advance(400);
    await fireWindow(touch('pointercancel'));
    expect(bar()).not.toBeNull();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a mouse never uses the gesture: a click is a tap', async () => {
    await render();
    await act(async () => {
      mic()?.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }),
      );
    });
    await advance(500);
    expect(bar()).toBeNull();
    await click(mic()!);
    expect(bar()).not.toBeNull();
  });
});

describe('the file picker no longer offers audio', () => {
  it('does not accept audio types (the recorder is the only way to send one)', async () => {
    await render();
    const accept = container.querySelector('input[type="file"]')?.getAttribute('accept') ?? '';
    expect(accept).toContain('image/png');
    expect(accept).not.toContain('audio/');
  });
});
