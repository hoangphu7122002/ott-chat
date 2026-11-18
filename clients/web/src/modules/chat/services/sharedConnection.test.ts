// Run: pnpm exec vitest run clients/web/src/modules/chat/services/sharedConnection.test.ts
// Relative imports only, no jsdom — same as chatSocket.test.ts, whose fake socket this reuses
// the idea of: the real `createChatSocket` runs against an injected `WebSocketLike`.
import { describe, expect, it, vi } from 'vitest';
import type { SocketFrame } from '@chat/contract/api/socket';
import { createChatSocket } from './chatSocket';
import type { WebSocketLike } from './chatSocket';
import { createSharedConnection } from './sharedConnection';
import type { Connectable } from './sharedConnection';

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
  send(): void {}
  close(): void {
    this.closed = true;
  }
}

/** A `defer` the test fires by hand, so "a tick later" is explicit. */
function manualDefer() {
  const pending: Array<() => void> = [];
  return {
    defer: (run: () => void) => {
      pending.push(run);
      return () => {
        const index = pending.indexOf(run);
        if (index >= 0) pending.splice(index, 1);
      };
    },
    fire: () => {
      for (const run of pending.splice(0)) run();
    },
    count: () => pending.length,
  };
}

function fakeConnection(): Connectable & { connects: number; disconnects: number } {
  return {
    connects: 0,
    disconnects: 0,
    connect() {
      this.connects += 1;
    },
    disconnect() {
      this.disconnects += 1;
    },
  };
}

describe('createSharedConnection', () => {
  it('two consumers share one connection: created and connected once', () => {
    const timer = manualDefer();
    const shared = createSharedConnection<ReturnType<typeof fakeConnection>>({ defer: timer.defer });
    const create = vi.fn(fakeConnection);

    const releaseA = shared.acquire(['svc'], create);
    const releaseB = shared.acquire(['svc'], create);

    expect(create).toHaveBeenCalledTimes(1);
    expect(shared.current()?.connects).toBe(1);
    releaseA();
    releaseB();
  });

  it('stays open while any consumer holds it, and closes after the last one releases', () => {
    const timer = manualDefer();
    const shared = createSharedConnection<ReturnType<typeof fakeConnection>>({ defer: timer.defer });
    const releaseA = shared.acquire(['svc'], fakeConnection);
    const releaseB = shared.acquire(['svc'], fakeConnection);
    const connection = shared.current();

    releaseA();
    timer.fire();
    expect(connection?.disconnects).toBe(0);

    releaseB();
    expect(connection?.disconnects).toBe(0); // deferred, not immediate
    timer.fire();
    expect(connection?.disconnects).toBe(1);
    expect(shared.current()).toBeNull();
  });

  it('a screen change (release, then acquire before the tick) never reconnects', () => {
    const timer = manualDefer();
    const shared = createSharedConnection<ReturnType<typeof fakeConnection>>({ defer: timer.defer });
    const create = vi.fn(fakeConnection);
    const releaseList = shared.acquire(['svc'], create);
    const connection = shared.current();

    releaseList(); // the old screen unmounts first...
    const releaseConversation = shared.acquire(['svc'], create); // ...then the next mounts
    timer.fire();

    expect(create).toHaveBeenCalledTimes(1);
    expect(connection?.disconnects).toBe(0);
    expect(timer.count()).toBe(0);
    releaseConversation();
  });

  it('releasing twice is harmless and does not steal another consumer’s reference', () => {
    const timer = manualDefer();
    const shared = createSharedConnection<ReturnType<typeof fakeConnection>>({ defer: timer.defer });
    const releaseA = shared.acquire(['svc'], fakeConnection);
    const releaseB = shared.acquire(['svc'], fakeConnection);
    const connection = shared.current();

    releaseA();
    releaseA();
    timer.fire();

    expect(connection?.disconnects).toBe(0);
    releaseB();
  });

  it('a consumer arriving with a different key replaces the connection immediately', () => {
    const timer = manualDefer();
    const shared = createSharedConnection<ReturnType<typeof fakeConnection>>({ defer: timer.defer });
    const first = shared.acquire(['svc', 'alice'], fakeConnection);
    const aliceConnection = shared.current();

    const second = shared.acquire(['svc', 'bob'], fakeConnection);

    expect(aliceConnection?.disconnects).toBe(1);
    expect(shared.current()).not.toBe(aliceConnection);
    // The stale holder letting go later must not close bob's connection.
    first();
    timer.fire();
    expect(shared.current()?.disconnects).toBe(0);
    second();
  });
});

describe('two consumers over the real chat socket', () => {
  it('open one WebSocket, and a frame reaches the handler once', async () => {
    const sockets: FakeSocket[] = [];
    const onFrame = vi.fn<(frame: SocketFrame) => void>();
    const timer = manualDefer();
    const shared = createSharedConnection<Connectable>({ defer: timer.defer });
    const build = (): Connectable =>
      createChatSocket({
        wsUrl: 'ws://localhost/ws',
        getAccessToken: () => Promise.resolve('token'),
        onFrame,
        onReconnect: () => {},
        createSocket: () => {
          const fake = new FakeSocket();
          sockets.push(fake);
          return fake;
        },
      });

    // ConversationListPage and ConversationPage both call useChatSocket().
    const releaseList = shared.acquire(['svc'], build);
    const releaseConversation = shared.acquire(['svc'], build);
    await flush();

    expect(sockets).toHaveLength(1);

    const frame: SocketFrame = { type: 'read', conversationId: 'c1', userId: 'u1', lastReadSeq: 4 };
    sockets[0]?.onmessage?.({ data: JSON.stringify(frame) });
    expect(onFrame).toHaveBeenCalledTimes(1);

    releaseList();
    releaseConversation();
    timer.fire();
    expect(sockets[0]?.closed).toBe(true);
    expect(sockets).toHaveLength(1);
  });
});
