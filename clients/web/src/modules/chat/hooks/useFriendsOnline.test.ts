// Run: pnpm exec vitest run clients/web/src/modules/chat/hooks/useFriendsOnline.test.ts
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { FriendsOnlineDto } from '@chat/contract/api/presence';
import type { SocketFrame } from '@chat/contract/api/socket';
import { isPersistedQueryKey } from '@web/configs/tanstack-query.config';
import { bindFriendsOnlineFeed, friendsOnlineQueryKey, FRIENDS_ONLINE_REFRESH_MS } from './useFriendsOnline';

/** A source the test drives by hand, standing in for the socket's `onChatFrame` / `onChatReconnect`. */
function fakeSource() {
  const frames = new Set<(frame: SocketFrame) => void>();
  const reconnects = new Set<() => void>();
  return {
    source: {
      onFrame: (listener: (frame: SocketFrame) => void) => {
        frames.add(listener);
        return () => void frames.delete(listener);
      },
      onReconnect: (listener: () => void) => {
        reconnects.add(listener);
        return () => void reconnects.delete(listener);
      },
    },
    push: (frame: SocketFrame) => frames.forEach((listener) => listener(frame)),
    reconnect: () => reconnects.forEach((listener) => listener()),
    listeners: () => frames.size + reconnects.size,
  };
}

const cached = (client: QueryClient) => client.getQueryData<FriendsOnlineDto>(friendsOnlineQueryKey);

describe('bindFriendsOnlineFeed (FR-3.10, D-181)', () => {
  it('a presence frame patches the cached list: online adds, offline removes', () => {
    const client = new QueryClient();
    client.setQueryData(friendsOnlineQueryKey, { online: ['a'] });
    const socket = fakeSource();
    bindFriendsOnlineFeed(client, socket.source);

    socket.push({ type: 'presence', userId: 'b', online: true });
    expect(cached(client)).toEqual({ online: ['a', 'b'] });

    socket.push({ type: 'presence', userId: 'a', online: false });
    expect(cached(client)).toEqual({ online: ['b'] });
  });

  it('a frame before the first pull does not invent a list', () => {
    const client = new QueryClient();
    const socket = fakeSource();
    bindFriendsOnlineFeed(client, socket.source);

    socket.push({ type: 'presence', userId: 'b', online: true });

    expect(cached(client)).toBeUndefined();
  });

  it('ignores every other kind of frame', () => {
    const client = new QueryClient();
    client.setQueryData(friendsOnlineQueryKey, { online: ['a'] });
    const socket = fakeSource();
    bindFriendsOnlineFeed(client, socket.source);

    socket.push({ type: 'typing', conversationId: 'c', userId: 'b' });
    socket.push({ type: 'read', conversationId: 'c', userId: 'b', lastReadSeq: 3 });

    expect(cached(client)).toEqual({ online: ['a'] });
  });

  it('a reconnect marks the list stale, so it is pulled again: frames sent while the socket was down are gone', () => {
    const client = new QueryClient();
    client.setQueryData(friendsOnlineQueryKey, { online: ['a'] });
    const socket = fakeSource();
    bindFriendsOnlineFeed(client, socket.source);
    expect(client.getQueryState(friendsOnlineQueryKey)?.isInvalidated).toBe(false);

    socket.reconnect();

    expect(client.getQueryState(friendsOnlineQueryKey)?.isInvalidated).toBe(true);
  });

  it('stops listening when unbound', () => {
    const client = new QueryClient();
    client.setQueryData(friendsOnlineQueryKey, { online: [] });
    const socket = fakeSource();
    const unbind = bindFriendsOnlineFeed(client, socket.source);
    expect(socket.listeners()).toBe(2);

    unbind();
    socket.push({ type: 'presence', userId: 'b', online: true });

    expect(socket.listeners()).toBe(0);
    expect(cached(client)).toEqual({ online: [] });
  });
});

describe('the friends-online query', () => {
  it('is never persisted to disk: who is online is a statement about a moment that is gone', () => {
    expect(isPersistedQueryKey(friendsOnlineQueryKey)).toBe(false);
  });

  it('is re-read every 60 s (the safety net of D-181)', () => {
    expect(FRIENDS_ONLINE_REFRESH_MS).toBe(60_000);
  });
});
