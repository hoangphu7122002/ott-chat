import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

/**
 * `public/sw.js` is plain JavaScript the browser fetches as-is, so it cannot import the app's model.
 * This loads the real file into a sandbox with a fake `self` and drives its listeners, which is the
 * nearest a unit test gets to a real push (the real one is the manual checklist in docs/ops/web-push.md).
 */
const SOURCE = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

interface FakeClient {
  visibilityState: 'visible' | 'hidden';
  url?: string;
  focus: () => Promise<unknown>;
  postMessage: (message: unknown) => void;
}

function load(windows: FakeClient[] = []) {
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    skipWaiting: vi.fn(),
    clients: {
      claim: vi.fn(),
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (url: string) => {
        opened.push(url);
      }),
    },
    registration: {
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      }),
    },
  };
  runInNewContext(SOURCE, { self });

  const dispatch = async (type: string, event: Record<string, unknown>) => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
  };
  const push = (payload: unknown) =>
    dispatch('push', { data: { json: () => payload } as unknown as Record<string, unknown> });
  return { self, shown, opened, listeners, dispatch, push };
}

const message = {
  type: 'message',
  title: 'Ada',
  body: 'hello',
  tag: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  data: { type: 'message', conversationId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', messageId: 'm1' },
};

describe('public/sw.js push handler (D-191)', () => {
  it('shows the notification with the sender as title, the body, and the conversation as tag', async () => {
    const w = load();

    await w.push(message);

    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]?.title).toBe('Ada');
    expect(w.shown[0]?.options).toMatchObject({
      body: 'hello',
      tag: message.tag,
      renotify: true,
      icon: '/icon-192.png',
      data: { conversationId: message.data.conversationId },
    });
  });

  it('skips while a window is visible: the app itself already shows the message (no double notification)', async () => {
    const visible: FakeClient = {
      visibilityState: 'visible',
      focus: async () => undefined,
      postMessage: () => undefined,
    };
    const w = load([visible]);

    await w.push(message);

    expect(w.shown).toEqual([]);
  });

  it('shows when every window is hidden', async () => {
    const hidden: FakeClient = {
      visibilityState: 'hidden',
      focus: async () => undefined,
      postMessage: () => undefined,
    };
    const w = load([hidden, hidden]);

    await w.push(message);

    expect(w.shown).toHaveLength(1);
  });

  it('still shows something for an unreadable or empty payload: a push that shows nothing can lose the permission', async () => {
    const empty = load();
    await empty.dispatch('push', { data: null });
    const broken = load();
    await broken.dispatch('push', {
      data: {
        json: () => {
          throw new Error('not json');
        },
      },
    });

    expect(empty.shown).toHaveLength(1);
    expect(broken.shown).toHaveLength(1);
    expect(empty.shown[0]?.title).toBe('ott chat');
    expect(empty.shown[0]?.options['body']).toBe('New message');
  });

  it('drops a conversation id that is not a plain id rather than carrying it into the click', async () => {
    const w = load();
    await w.push({ ...message, tag: undefined, data: { conversationId: '../../evil' } });
    expect(w.shown[0]?.options['data']).toEqual({ conversationId: null });
    expect(w.shown[0]?.options['tag']).toBeUndefined();
  });
});

describe('public/sw.js notification click', () => {
  const click = (conversationId: unknown, windows: FakeClient[]) => {
    const w = load(windows);
    const close = vi.fn();
    return {
      w,
      close,
      run: () => w.dispatch('notificationclick', { notification: { close, data: { conversationId } } }),
    };
  };

  it('focuses an open window and tells it which conversation to open', async () => {
    const focus = vi.fn(async () => undefined);
    const postMessage = vi.fn();
    const { w, close, run } = click('c_1', [{ visibilityState: 'hidden', focus, postMessage }]);

    await run();

    expect(close).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith({ type: 'ott:open-conversation', conversationId: 'c_1' });
    expect(w.opened).toEqual([]);
  });

  it('opens /c/<id> when no window exists', async () => {
    const { w, run } = click('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', []);
    await run();
    expect(w.opened).toEqual(['/c/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b']);
  });

  it('opens the app root for a missing or unsafe id', async () => {
    for (const id of [undefined, null, '../x', 'a/b', 42]) {
      const { w, run } = click(id, []);
      await run();
      expect(w.opened).toEqual(['/']);
    }
  });
});

// D-193 — the other types: each shows what the server worded, collapses on its tag, and a tap goes to the right place.
describe('public/sw.js notification types (D-193)', () => {
  const GROUP = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

  it('shows a mention under its own tag and opens the conversation', async () => {
    const w = load();
    await w.push({
      type: 'mention',
      title: 'Ada mentioned you',
      body: 'hi @you',
      tag: `mention:${GROUP}`,
      data: { type: 'mention', conversationId: GROUP, messageId: 'm1' },
    });
    expect(w.shown[0]?.title).toBe('Ada mentioned you');
    expect(w.shown[0]?.options).toMatchObject({
      tag: `mention:${GROUP}`,
      renotify: true,
      data: { conversationId: GROUP },
    });
  });

  it('shows a friend request that opens the request inbox, by a fixed path', async () => {
    const w = load();
    await w.push({
      type: 'friend_request',
      title: 'New friend request',
      body: 'Ada sent you a friend request',
      tag: 'friend-request:r1',
      data: { type: 'friend_request', requestId: 'r1', userId: 'u1', path: '//evil.example' },
    });
    expect(w.shown[0]?.options['data']).toEqual({ conversationId: null, path: '/contacts/requests' });
  });

  it('shows a reaction and a group-added notification as sent', async () => {
    const w = load();
    await w.push({
      type: 'reaction',
      title: 'Rae',
      body: 'Reacted ❤️ to your message',
      tag: 'reaction:m1',
      data: { type: 'reaction', conversationId: GROUP, messageId: 'm1' },
    });
    await w.push({
      type: 'group_added',
      title: 'Team',
      body: 'Ada added you to the group',
      tag: `group:${GROUP}`,
      data: { type: 'group_added', conversationId: GROUP },
    });
    expect(w.shown.map((n) => n.options['tag'])).toEqual(['reaction:m1', `group:${GROUP}`]);
  });

  it('a tap on a friend request opens the inbox: navigates an open window, or opens one', async () => {
    const navigate = vi.fn(async () => undefined);
    const open = load([
      { visibilityState: 'hidden', focus: async () => undefined, postMessage: vi.fn(), navigate } as never,
    ]);
    await open.dispatch('notificationclick', {
      notification: { close: vi.fn(), data: { conversationId: null, path: '/contacts/requests' } },
    });
    expect(navigate).toHaveBeenCalledWith('/contacts/requests');

    const closed = load([]);
    await closed.dispatch('notificationclick', {
      notification: { close: vi.fn(), data: { conversationId: null, path: '/contacts/requests' } },
    });
    expect(closed.opened).toEqual(['/contacts/requests']);
  });

  it('ignores any other path in the notification data', async () => {
    const w = load([]);
    await w.dispatch('notificationclick', {
      notification: { close: vi.fn(), data: { conversationId: null, path: 'https://evil.example' } },
    });
    expect(w.opened).toEqual(['/']);
  });
});

describe('public/sw.js stays a non-caching worker (D-188)', () => {
  it('registers exactly install, activate, push and notificationclick', () => {
    expect([...load().listeners.keys()].sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
  });
});
