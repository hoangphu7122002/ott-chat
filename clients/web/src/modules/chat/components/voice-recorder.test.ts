// @vitest-environment happy-dom
import { StrictMode, act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaDto } from '@chat/contract/api/message';
import { I18nProvider } from '@web/shared/i18n';
import { createCallState } from '@web/modules/calls/model/call-machine';
import { createFakeCapture } from '@web/modules/chat/media/voice-test-kit';
import type { FakeCaptureControls } from '@web/modules/chat/media/voice-test-kit';
import { UploadError } from '@web/modules/chat/media/upload';
import { useCallStore } from '@web/stores/callStore';
import { VoiceRecorderPanel } from './VoiceRecorderPanel';
import type { VoiceCommands, VoiceRecorderPanelProps } from './VoiceRecorderPanel';

/**
 * The recording bar against a fake microphone, a fake `MediaRecorder` session and
 * a fake upload, on fake timers: the path a person takes (record, pause, review,
 * send), what each refusal says, the five-minute cap, a failed upload that keeps
 * the recording, and the keys. What a real microphone, a real recorder and a real
 * phone do is the manual list.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({ status: 'signedIn', user: { id: 'u-me', email: 'me@x.test', displayName: 'Me' } }),
}));

const getMediaUploadUrl = vi.fn((_conversationId: string, request: { contentType: string }) =>
  Promise.resolve({
    ok: true as const,
    value: {
      url: 'https://s3.test',
      fields: { key: 'uploads/u-me/1', 'Content-Type': request.contentType },
      key: 'uploads/u-me/1',
    },
  }),
);
const chatService = { getMediaUploadUrl };
vi.mock('@web/modules/chat/hooks/useChatService', () => ({ useChatService: () => chatService }));

let container: HTMLElement;
let root: Root;
let capture: FakeCaptureControls;
let onDeliver: ReturnType<typeof vi.fn>;
let onClose: ReturnType<typeof vi.fn>;
let commands: VoiceCommands | null;
let uploads: { file: File; fields: Record<string, string> }[];
let uploadImpl: () => Promise<void>;
let reducedMotion = false;

const fakeUpload = (target: { fields: Record<string, string> }, file: File): Promise<void> => {
  uploads.push({ file, fields: target.fields });
  return uploadImpl();
};

async function mount(props: Partial<VoiceRecorderPanelProps> = {}, strict = false): Promise<void> {
  const panel = createElement(VoiceRecorderPanel, {
    conversationId: 'c1',
    onDeliver: onDeliver as unknown as (media: MediaDto) => void,
    onClose: onClose as unknown as (announcement: string | null) => void,
    onReady: (made: VoiceCommands) => {
      commands = made;
    },
    capture: capture.capture,
    uploadDeps: { upload: fakeUpload as never, capturePoster: vi.fn() },
    ...props,
  });
  await act(async () => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: strict ? createElement(StrictMode, null, panel) : panel,
      }),
    );
  });
  await flush();
}

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await flush();
};

const button = (name: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (el) => el.getAttribute('aria-label') === name || el.textContent === name,
  );
  if (!found)
    throw new Error(
      `no button "${name}"; have: ${[...container.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent).join(' | ')}`,
    );
  return found;
};
const hasButton = (name: string): boolean =>
  [...container.querySelectorAll('button')].some(
    (el) => el.getAttribute('aria-label') === name || el.textContent === name,
  );
const press = async (name: string): Promise<void> => {
  await act(async () => {
    button(name).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
};
const key = async (target: Element, name: string): Promise<void> => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });
  await flush();
};
const bar = (): HTMLElement => {
  const el = container.querySelector<HTMLElement>('[data-testid="voice-recorder"]');
  if (!el) throw new Error('no recording bar');
  return el;
};
const clock = (): string | undefined => container.querySelector('[role="timer"]')?.textContent ?? undefined;
const liveText = (): string =>
  [...container.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent).join('');
const alertText = (): string => container.querySelector('[role="alert"]')?.textContent ?? '';

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'],
  });
  capture = createFakeCapture();
  onDeliver = vi.fn();
  onClose = vi.fn();
  commands = null;
  uploads = [];
  uploadImpl = () => Promise.resolve();
  reducedMotion = false;
  getMediaUploadUrl.mockClear();
  useCallStore.setState({
    snapshot: { ...useCallStore.getState().snapshot, state: createCallState('u-me') },
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reducedMotion && query.includes('reduce'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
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
  vi.unstubAllGlobals();
});

describe('record, pause, review, send', () => {
  it('asks for the microphone only when the bar opens (the mic tap), then records with a ticking clock', async () => {
    expect(capture.start).not.toHaveBeenCalled();
    await mount();
    expect(capture.start).toHaveBeenCalledTimes(1);
    expect(clock()).toBe('0:00');
    await advance(3000);
    expect(clock()).toBe('0:03');
    for (const name of ['Delete recording', 'Pause recording', 'Stop and review', 'Send voice message']) {
      expect(hasButton(name)).toBe(true);
    }
  });

  it('pause makes a preview you can listen to, resume continues, stop gives the draft, send uploads and delivers', async () => {
    await mount();
    await advance(2000);
    await press('Pause recording');
    expect(capture.sessions[0]?.spies.pause).toHaveBeenCalled();
    expect(hasButton('Resume recording')).toBe(true);
    // The partial recording can be played before deciding.
    expect(container.querySelector('[data-testid="voice-player"]')).not.toBeNull();
    expect(clock()).toBe('0:02');

    await advance(30_000); // paused: the clock does not move
    expect(clock()).toBe('0:02');

    await press('Resume recording');
    expect(capture.sessions[0]?.spies.resume).toHaveBeenCalled();
    await advance(2000);
    await press('Stop and review');
    expect(container.querySelector('[data-testid="voice-player"]')).not.toBeNull();
    expect(hasButton('Send voice message')).toBe(true);
    expect(onDeliver).not.toHaveBeenCalled();

    await press('Send voice message');
    expect(uploads).toHaveLength(1);
    // Bare content type, from the recorder's webm/opus.
    expect(uploads[0]?.file.type).toBe('audio/webm');
    expect(uploads[0]?.fields['Content-Type']).toBe('audio/webm');
    expect(getMediaUploadUrl.mock.calls[0]?.[1]).toMatchObject({
      contentType: 'audio/webm',
      durationMs: 4000,
    });
    expect(onDeliver).toHaveBeenCalledTimes(1);
    const media = onDeliver.mock.calls[0]?.[0] as MediaDto;
    expect(media).toMatchObject({ key: 'uploads/u-me/1', contentType: 'audio/webm', durationMs: 4000 });
    expect(media.peaks).toHaveLength(48);
    expect(onClose).toHaveBeenCalledWith('Voice message sent');
    expect(capture.sessions[0]?.spies.release).toHaveBeenCalled();
  });

  it('the send button sends straight from recording', async () => {
    await mount();
    await advance(2500);
    await press('Send voice message');
    expect(onDeliver).toHaveBeenCalledTimes(1);
  });

  it('shows upload progress as a pending message while the upload runs', async () => {
    let finish: () => void = () => undefined;
    uploadImpl = () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
    await mount();
    await advance(2500);
    await press('Send voice message');
    const progress = container.querySelector('[role="progressbar"]');
    expect(progress).not.toBeNull();
    expect(progress?.getAttribute('aria-label')).toBe('Sending voice message…');
    expect(container.querySelector('[role="slider"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(hasButton('Delete recording')).toBe(false); // an upload in flight is not cancellable
    finish();
    await flush();
    expect(onDeliver).toHaveBeenCalledTimes(1);
  });
});

describe('cancel and discard', () => {
  it('the trash cancels with no confirmation, releases the microphone and says so', async () => {
    await mount();
    await advance(3000);
    await press('Delete recording');
    expect(onClose).toHaveBeenCalledWith('Recording cancelled');
    expect(capture.sessions[0]?.spies.release).toHaveBeenCalled();
    expect(uploads).toHaveLength(0);
    expect(onDeliver).not.toHaveBeenCalled();
  });

  it('a take under a second is dropped silently, whichever way it ends', async () => {
    await mount();
    await advance(600);
    await press('Stop and review');
    expect(onClose).toHaveBeenCalledWith(null);
    expect(uploads).toHaveLength(0);
    expect(onDeliver).not.toHaveBeenCalled();
  });

  it('Send under a second also discards silently', async () => {
    await mount();
    await advance(400);
    await press('Send voice message');
    expect(onClose).toHaveBeenCalledWith(null);
    expect(getMediaUploadUrl).not.toHaveBeenCalled();
  });

  it('leaving (unmount) mid-recording releases the microphone', async () => {
    await mount();
    await advance(1500);
    await act(async () => root.unmount());
    expect(capture.sessions[0]?.spies.release).toHaveBeenCalled();
    root = createRoot(container);
  });

  it('under StrictMode (which runs the start twice in development) the first stream is released and one recording survives', async () => {
    await mount({}, true);
    expect(capture.start.mock.calls.length).toBeGreaterThanOrEqual(1);
    const live = capture.sessions.filter((made) => made.spies.release.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    expect(clock()).toBe('0:00');
  });
});

describe('when the microphone is not available', () => {
  it.each([
    ['NotAllowedError', /blocked.*settings/i],
    ['NotFoundError', /No microphone found/],
    ['NotReadableError', /in use by another app/],
  ])('%s says why, as an alert', async (name, pattern) => {
    capture.rejectWith = name;
    await mount();
    expect(alertText()).toMatch(pattern);
    expect(container.querySelector('[role="timer"]')).toBeNull();
    await press('Close');
    expect(onClose).toHaveBeenCalledWith(null);
  });

  it('denied tells the person how to turn it back on', async () => {
    capture.rejectWith = 'NotAllowedError';
    await mount();
    expect(alertText()).toBe(
      'Microphone access is blocked. Allow it in your browser or app settings, then tap the microphone again.',
    );
  });

  it('in a call: a message, and the browser is never asked', async () => {
    useCallStore.setState({
      snapshot: {
        ...useCallStore.getState().snapshot,
        state: { ...createCallState('u-me'), phase: 'connected' },
      },
    });
    await mount();
    expect(alertText()).toBe('You are on a call. You can record a voice message after it ends.');
    expect(capture.start).not.toHaveBeenCalled();
  });

  it('a browser that cannot record says so, and is never asked', async () => {
    capture.supported = false;
    await mount();
    expect(alertText()).toBe('This browser cannot record voice messages.');
    expect(capture.start).not.toHaveBeenCalled();
  });

  it('while the permission prompt is open: a waiting message and a way to back out', async () => {
    const gate = capture.hold();
    await mount();
    expect(container.textContent).toContain('Waiting for microphone permission…');
    await press('Delete recording');
    gate.resolve();
    await flush();
    // The stream that arrives after backing out is released, not kept.
    expect(capture.sessions[0]?.spies.release).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith('Recording cancelled');
  });

  it('speaks Vietnamese', async () => {
    capture.rejectWith = 'NotAllowedError';
    await act(async () => {
      root.render(
        createElement(I18nProvider, {
          initialLocale: 'vi',
          children: createElement(VoiceRecorderPanel, {
            conversationId: 'c1',
            onDeliver: onDeliver as never,
            onClose: onClose as never,
            capture: capture.capture,
          }),
        }),
      );
    });
    await flush();
    expect(alertText()).toContain('Quyền dùng micro đang bị chặn');
  });
});

describe('the five-minute cap', () => {
  it('warns in text at 290 s, announces it once, and stops into a DRAFT at 300 s without sending', async () => {
    await mount();
    await advance(289_000);
    expect(container.textContent).not.toContain('s left');
    await advance(1100);
    expect(container.textContent).toContain('10 s left');
    expect(liveText()).toBe('Ten seconds left');

    await advance(10_000);
    // A draft: listen, then decide. Nothing was sent.
    expect(container.textContent).toContain('Time limit reached. Listen to your recording, then send it.');
    expect(hasButton('Send voice message')).toBe(true);
    expect(hasButton('Pause recording')).toBe(false);
    expect(clock()).toBe('5:00');
    expect(uploads).toHaveLength(0);
    expect(onDeliver).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await press('Send voice message');
    expect(getMediaUploadUrl.mock.calls[0]?.[1]).toMatchObject({ durationMs: 300_000 });
    expect(onDeliver).toHaveBeenCalledTimes(1);
  });
});

describe('a failed upload keeps the recording', () => {
  it('shows the reason and Retry; Retry sends the very same bytes; the message is delivered once', async () => {
    uploadImpl = () => Promise.reject(new UploadError(0, 'network error during upload'));
    await mount();
    await advance(3000);
    await press('Send voice message');
    expect(alertText()).toBe('Upload failed — check your connection and try again.');
    expect(hasButton('Retry')).toBe(true);
    expect(hasButton('Delete recording')).toBe(true);
    expect(onDeliver).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(liveText()).toBe('Voice message failed to send');

    uploadImpl = () => Promise.resolve();
    await press('Retry');
    expect(uploads).toHaveLength(2);
    expect(await uploads[1]?.file.text()).toBe(await uploads[0]?.file.text());
    expect(await uploads[1]?.file.text()).toBe('opus-bytes');
    expect(onDeliver).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith('Voice message sent');
  });

  it('the trash on a failed take throws it away', async () => {
    uploadImpl = () => Promise.reject(new UploadError(500));
    await mount();
    await advance(3000);
    await press('Send voice message');
    await press('Delete recording');
    expect(onClose).toHaveBeenCalledWith('Recording cancelled');
    expect(onDeliver).not.toHaveBeenCalled();
  });
});

describe('keys', () => {
  it('Escape deletes, Enter sends, Space pauses and resumes — with the bar focused', async () => {
    await mount();
    await advance(2500);
    await key(bar(), ' ');
    expect(hasButton('Resume recording')).toBe(true);
    await key(bar(), ' ');
    expect(hasButton('Pause recording')).toBe(true);
    await key(bar(), 'Enter');
    expect(onDeliver).toHaveBeenCalledTimes(1);
  });

  it('Escape cancels', async () => {
    await mount();
    await advance(2500);
    await key(bar(), 'Escape');
    expect(onClose).toHaveBeenCalledWith('Recording cancelled');
  });

  it("a key pressed on a button inside the bar is that button's, not a shortcut", async () => {
    await mount();
    await advance(2500);
    await key(button('Delete recording'), 'Enter');
    await key(button('Pause recording'), ' ');
    expect(onDeliver).not.toHaveBeenCalled();
    expect(hasButton('Pause recording')).toBe(true);
  });

  it('focuses the bar when it opens, so the keys work at once', async () => {
    await mount();
    expect(document.activeElement).toBe(bar());
  });

  it('does not touch keys pressed outside the bar', async () => {
    await mount();
    await advance(2500);
    const input = document.createElement('input');
    document.body.appendChild(input);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(hasButton('Pause recording')).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    input.remove();
  });
});

describe('announcements', () => {
  it('says started, paused, resumed in one polite live region, and never the running clock', async () => {
    await mount();
    expect(liveText()).toBe('Recording started');
    await advance(3000);
    expect(liveText()).toBe('Recording started');
    await press('Pause recording');
    expect(liveText()).toBe('Recording paused');
    await press('Resume recording');
    expect(liveText()).toBe('Recording resumed');
    await advance(5000);
    expect(liveText()).not.toMatch(/\d:\d\d/);
    const live = container.querySelectorAll('[aria-live="polite"]');
    expect(live).toHaveLength(1);
    // The clock is a timer: silent unless asked.
    expect(container.querySelector('[role="timer"]')?.getAttribute('aria-live')).toBe('off');
  });

  it('a stopped draft is announced; the close carries "Voice message sent" to the composer', async () => {
    await mount();
    await advance(2500);
    await press('Stop and review');
    expect(liveText()).toBe('Recording stopped. Ready to send.');
  });
});

describe('prefers-reduced-motion', () => {
  const heights = (): string[] =>
    [...container.querySelectorAll<HTMLElement>('[data-testid="voice-levels"] span')].map(
      (el) => el.style.height,
    );

  it('draws one static row of bars and a dot that does not pulse', async () => {
    reducedMotion = true;
    await mount();
    const before = heights();
    capture.sessions[0]!.level = 0.9;
    await advance(2000);
    expect(heights()).toEqual(before);
    expect(new Set(heights()).size).toBe(1);
    expect(container.querySelector('.motion-safe\\:animate-pulse')).not.toBeNull(); // only under motion-safe
  });

  it('otherwise the bars follow the input level', async () => {
    await mount();
    capture.sessions[0]!.level = 0.9;
    await advance(75 * 40);
    expect(new Set(heights()).size).toBeGreaterThan(0);
    expect(heights().at(-1)).toBe('90%');
  });
});

describe('the press-and-hold shortcut drives the same bar', () => {
  it('shows the hint under the thumb while held', async () => {
    await mount({ hold: { intent: 'none' } });
    expect(container.textContent).toContain('Release to send · slide left to cancel · slide up to lock');
    await mount({ hold: { intent: 'cancel' } });
    expect(container.textContent).toContain('Release to cancel');
    await mount({ hold: { intent: 'lock' } });
    expect(container.textContent).toContain('Release to lock');
  });

  it('hands the composer send and cancel commands', async () => {
    await mount();
    await advance(2500);
    commands?.send();
    await flush();
    expect(onDeliver).toHaveBeenCalledTimes(1);
  });

  it('cancel from the gesture deletes', async () => {
    await mount();
    await advance(2500);
    commands?.cancel();
    await flush();
    expect(onClose).toHaveBeenCalledWith('Recording cancelled');
  });
});

describe('every control is a real, named button', () => {
  it('has a label on every button while recording, and none is a bare icon', async () => {
    await mount();
    for (const el of container.querySelectorAll('button')) {
      expect(el.getAttribute('aria-label') ?? el.textContent).toBeTruthy();
      expect(el.className).toContain('tap-target');
    }
  });
});
