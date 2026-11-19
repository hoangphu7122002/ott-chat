// Run: pnpm exec vitest run clients/web/src/modules/chat/services/chatSocket.test.ts
// (only relative imports at runtime plus a type-only @chat/contract import, so —
// same as model/merge.test.ts and chatService.mock.test.ts — no --config needed.)
//
// @ott/web has no jsdom (see clients/web/vitest.config.ts), so this exercises
// `createChatSocket` against an injected fake `WebSocketLike` and a fake
// `scheduleReconnect` rather than a real browser WebSocket or a real timer.
import { describe, expect, it, vi } from 'vitest';
import { backoffDelayMs, createChatSocket, resolveWsUrl } from './chatSocket';
import type { CancelReconnect, WebSocketLike } from './chatSocket';

/** Lets the microtask queue drain — `connect()` reads the token asynchronously before opening. */
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

class FakeSocket implements WebSocketLike {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }
}

interface Harness {
  readonly urls: string[];
  readonly sockets: FakeSocket[];
  readonly onFrame: ReturnType<typeof vi.fn>;
  readonly onReconnect: ReturnType<typeof vi.fn>;
  readonly scheduled: Array<{ delayMs: number; run: () => void; cancel: ReturnType<typeof vi.fn> }>;
  readonly socket: ReturnType<typeof createChatSocket>;
}

function buildHarness(token: string | null = 'test-token'): Harness {
  const urls: string[] = [];
  const sockets: FakeSocket[] = [];
  const onFrame = vi.fn();
  const onReconnect = vi.fn();
  const scheduled: Harness['scheduled'] = [];

  const socket = createChatSocket({
    wsUrl: 'ws://localhost/ws',
    getAccessToken: () => Promise.resolve(token),
    onFrame,
    onReconnect,
    createSocket: (url) => {
      urls.push(url);
      const fake = new FakeSocket();
      sockets.push(fake);
      return fake;
    },
    scheduleReconnect: (delayMs, run) => {
      const cancel = vi.fn();
      scheduled.push({ delayMs, run, cancel });
      return cancel as CancelReconnect;
    },
    backoffMs: (attempt) => attempt, // deterministic and easy to assert on
  });

  return { urls, sockets, onFrame, onReconnect, scheduled, socket };
}

describe('createChatSocket', () => {
  it('opens with the access token as a query parameter — a browser WebSocket cannot set headers', async () => {
    const h = buildHarness('secret-token');

    h.socket.connect();
    await flush();

    expect(h.urls).toEqual(['ws://localhost/ws?token=secret-token']);
  });

  it('sends an empty token rather than the literal string "null" when signed out mid-flight', async () => {
    const h = buildHarness(null);

    h.socket.connect();
    await flush();

    expect(h.urls).toEqual(['ws://localhost/ws?token=']);
  });

  it('parses an incoming frame and hands it to onFrame, untouched', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();

    const frame = { type: 'message', message: { id: 'm1', conversationId: 'c1' } };
    h.sockets[0]!.onmessage?.({ data: JSON.stringify(frame) });

    expect(h.onFrame).toHaveBeenCalledWith(frame);
  });

  it('does not call onReconnect for the first connection of a session', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();

    h.sockets[0]!.onopen?.();

    expect(h.onReconnect).not.toHaveBeenCalled();
  });

  it('calls onReconnect once a connection opens again after having been open before (FR-3.6: refetch history)', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onopen?.();

    // The socket drops...
    h.sockets[0]!.onclose?.();
    expect(h.scheduled).toHaveLength(1);

    // ...and the scheduled retry runs.
    h.scheduled[0]!.run();
    await flush();
    h.sockets[1]!.onopen?.();

    expect(h.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('reconnects with the backoff delay for the current attempt, and resets it once open', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();

    h.sockets[0]!.onclose?.();
    expect(h.scheduled[0]!.delayMs).toBe(0); // attempt 0 — backoffMs is the identity here

    h.scheduled[0]!.run();
    await flush();
    h.sockets[1]!.onclose?.();
    expect(h.scheduled[1]!.delayMs).toBe(1); // attempt 1 — never opened in between, so it climbed

    h.scheduled[1]!.run();
    await flush();
    h.sockets[2]!.onopen?.(); // opens: attempt resets to 0
    h.sockets[2]!.onclose?.();
    expect(h.scheduled[2]!.delayMs).toBe(0);
  });

  it('an error closes the socket, which is the one path reconnect-with-backoff has to handle', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();

    h.sockets[0]!.onerror?.();

    expect(h.sockets[0]!.closed).toBe(true);
  });

  it('is idempotent — a second connect() while already connecting does not open a second socket', async () => {
    const h = buildHarness();
    h.socket.connect();
    h.socket.connect();
    await flush();

    expect(h.urls).toHaveLength(1);
  });

  it('disconnect() closes the socket and does not reconnect', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();

    h.socket.disconnect();
    expect(h.sockets[0]!.closed).toBe(true);

    h.sockets[0]!.onclose?.();
    expect(h.scheduled).toHaveLength(0);
  });

  it('disconnect() cancels a pending reconnect', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onclose?.();
    expect(h.scheduled).toHaveLength(1);

    h.socket.disconnect();

    expect(h.scheduled[0]!.cancel).toHaveBeenCalledOnce();
  });

  it("does not leak a second socket when disconnect() then connect() run before the first connect()'s token lookup settles", async () => {
    // `getAccessToken()` never resolves synchronously (see the comment on
    // `generation` in chatSocket.ts), so there is always a window between
    // connect() and the socket actually opening. React StrictMode's
    // synchronous mount→cleanup→mount (`useChatSocket.ts`'s effect) lands
    // exactly in that window on every dev render: connect(); disconnect();
    // connect(); — all before any microtask fires. Without the `generation`
    // guard, the first (stale) connect()'s token lookup would go on to open a
    // socket nothing ever closes, on every single dev mount of a chat page.
    const h = buildHarness();

    h.socket.connect();
    h.socket.disconnect();
    h.socket.connect();
    await flush();

    expect(h.sockets).toHaveLength(1);
    expect(h.sockets[0]!.closed).toBe(false);

    const frame = { type: 'message', message: { id: 'm1', conversationId: 'c1' } };
    h.sockets[0]!.onmessage?.({ data: JSON.stringify(frame) });
    expect(h.onFrame).toHaveBeenCalledTimes(1);
  });

  it('connect() after disconnect() opens a fresh session — onReconnect stays session-scoped', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onopen?.();
    h.socket.disconnect();

    h.socket.connect();
    await flush();
    h.sockets[1]!.onopen?.();

    expect(h.onReconnect).not.toHaveBeenCalled();
  });
});

describe('send', () => {
  it('serialises the frame as JSON and writes it to the live socket — T6 (typing) is the first caller', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onopen?.();

    h.socket.send({ type: 'typing', conversationId: 'c1', userId: 'u1' });

    expect(h.sockets[0]!.sent).toEqual([
      JSON.stringify({ type: 'typing', conversationId: 'c1', userId: 'u1' }),
    ]);
  });

  it('drops the frame silently when nothing is connected — losing a typing ping is invisible, unlike a message send', async () => {
    const h = buildHarness();

    expect(() => h.socket.send({ type: 'typing', conversationId: 'c1', userId: 'u1' })).not.toThrow();
  });

  it('drops the frame while the socket is still CONNECTING — a browser WebSocket throws there (W-6)', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();

    expect(() => h.socket.send({ type: 'typing', conversationId: 'c1', userId: 'u1' })).not.toThrow();
    expect(h.sockets[0]!.sent).toEqual([]);
  });

  it('drops the frame once the socket has closed and before a reconnect opens', async () => {
    const h = buildHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onopen?.();
    h.sockets[0]!.onclose?.();

    h.socket.send({ type: 'typing', conversationId: 'c1', userId: 'u1' });

    expect(h.sockets[0]!.sent).toEqual([]);
  });
});

describe('backoffDelayMs (full jitter)', () => {
  it('draws uniformly below a ceiling that doubles from 500ms, capped at 30s', () => {
    const nearOne = () => 0.999999;
    expect(backoffDelayMs(0, nearOne)).toBe(499);
    expect(backoffDelayMs(1, nearOne)).toBe(999);
    expect(backoffDelayMs(3, nearOne)).toBe(3999);
    expect(backoffDelayMs(20, nearOne)).toBe(29_999);
    expect(backoffDelayMs(2, () => 0.5)).toBe(1000);
  });

  it('never goes under the 250ms floor, even when the draw is 0', () => {
    expect(backoffDelayMs(0, () => 0)).toBe(250);
    expect(backoffDelayMs(10, () => 0)).toBe(250);
  });

  it('defaults to Math.random and stays inside [250, ceiling]', () => {
    for (let i = 0; i < 100; i += 1) {
      const d = backoffDelayMs(4);
      expect(d).toBeGreaterThanOrEqual(250);
      expect(d).toBeLessThanOrEqual(8000);
    }
  });
});

describe('resolveWsUrl', () => {
  it('defaults to /ws on the current origin, ws: for http:', () => {
    expect(resolveWsUrl(undefined, { protocol: 'http:', host: 'localhost:5173' })).toBe(
      'ws://localhost:5173/ws',
    );
  });

  it('defaults to wss: for https: — same-origin, no CORS, mirrors apiBaseUrl (D-96)', () => {
    expect(resolveWsUrl(undefined, { protocol: 'https:', host: 'app.ott-chat.example' })).toBe(
      'wss://app.ott-chat.example/ws',
    );
  });

  it('splices a configured relative path onto the current origin', () => {
    expect(resolveWsUrl('/realtime', { protocol: 'https:', host: 'app.ott-chat.example' })).toBe(
      'wss://app.ott-chat.example/realtime',
    );
  });

  it('K2 native shell: with no override, the socket goes to the API origin, not https://localhost', () => {
    expect(
      resolveWsUrl(undefined, { protocol: 'https:', host: 'localhost' }, 'https://chat.phufamily.com/api/v1'),
    ).toBe('wss://chat.phufamily.com/ws');
    expect(
      resolveWsUrl('/realtime', { protocol: 'https:', host: 'localhost' }, 'http://10.0.2.2:3100/api/v1'),
    ).toBe('ws://10.0.2.2:3100/realtime');
  });

  it('K2: a relative API base falls back to the page origin, and an absolute override still wins', () => {
    expect(resolveWsUrl(undefined, { protocol: 'http:', host: 'localhost:5173' }, '/api/v1')).toBe(
      'ws://localhost:5173/ws',
    );
    expect(
      resolveWsUrl(
        'wss://ws.example/prod',
        { protocol: 'https:', host: 'localhost' },
        'https://api.example/v1',
      ),
    ).toBe('wss://ws.example/prod');
  });

  it('passes an already-absolute override through unchanged — the packaged desktop build (VITE_WS_URL)', () => {
    expect(resolveWsUrl('wss://ws.ott-chat.example/prod', { protocol: 'http:', host: 'localhost' })).toBe(
      'wss://ws.ott-chat.example/prod',
    );
  });
});

describe('createChatSocket onStatus (the shell banner reads this)', () => {
  function statusHarness() {
    const statuses: string[] = [];
    const sockets: FakeSocket[] = [];
    const socket = createChatSocket({
      wsUrl: 'ws://localhost/ws',
      getAccessToken: () => Promise.resolve('t'),
      onFrame: vi.fn(),
      onReconnect: vi.fn(),
      onStatus: (status) => statuses.push(status),
      createSocket: () => {
        const fake = new FakeSocket();
        sockets.push(fake);
        return fake;
      },
      scheduleReconnect: () => () => undefined,
    });
    return { statuses, sockets, socket };
  }

  it('reports open, closed on an unrequested drop, and stopped on disconnect', async () => {
    const h = statusHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onopen?.();
    h.sockets[0]!.onclose?.();
    h.socket.disconnect();

    expect(h.statuses).toEqual(['open', 'closed', 'stopped']);
  });

  it('does not report "closed" for a close it asked for itself', async () => {
    const h = statusHarness();
    h.socket.connect();
    await flush();
    h.sockets[0]!.onopen?.();
    h.socket.disconnect();
    h.sockets[0]!.onclose?.();

    expect(h.statuses).toEqual(['open', 'stopped']);
  });
});
