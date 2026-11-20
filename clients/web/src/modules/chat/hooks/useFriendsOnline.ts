import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { applyPresenceFrame, onlineIdSet } from '@web/modules/chat/model/friends-online';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { onChatFrame, onChatReconnect } from '@web/modules/chat/hooks/useChatSocket';
import type { FriendsOnlineDto } from '@chat/contract/api/presence';
import type { SocketFrame } from '@chat/contract/api/socket';

/**
 * Not under `contacts` or `profile`: this is never persisted (`PERSISTED_QUERY_ROOTS`). "Who is
 * online" read from disk after a reload would be a statement about a moment that is gone.
 */
export const friendsOnlineQueryKey = ['presence', 'friends'] as const;

/**
 * D-182, FR-3.10: the safety net. `$disconnect` can lag after an app is killed, and a push can be
 * missed, so the list is re-read every 60 s — but only while something is showing it and the
 * tab is visible. TanStack Query pauses an interval refetch for a hidden tab
 * (`refetchIntervalInBackground: false`) and a query with no mounted observer has no interval,
 * which is "stop when the screen is not visible" without a timer of our own.
 */
export const FRIENDS_ONLINE_REFRESH_MS = 60_000;

/**
 * Friends online (FR-3.10, D-181): the initial state by pull, the changes by `PresenceFrame`.
 *
 * `online` is every online friend the caller may see; a friend who is hidden, blocked or offline
 * is simply not in it, and the server does not say which. `ready` is false until the first read
 * lands, so a screen can draw nothing rather than a confident "nobody is online".
 *
 * Every mounted caller shares one query (one request, one cache entry), however many screens
 * read it. The frames are applied by `useFriendsOnlineFeed`, mounted once by the shell.
 */
export function useFriendsOnline(): { readonly online: ReadonlySet<string>; readonly ready: boolean } {
  const chatService = useChatService();
  const query = useQuery({
    queryKey: friendsOnlineQueryKey,
    queryFn: () => chatService.getFriendsOnline().then(unwrapApiResult),
    refetchInterval: FRIENDS_ONLINE_REFRESH_MS,
    refetchIntervalInBackground: false,
    // The shell's default turns this off for server state that does not change under a reader;
    // presence does, and coming back to a tab is exactly when it is most likely to be wrong.
    refetchOnWindowFocus: true,
    // Fresh enough that opening the screen twice in a few seconds is one request.
    staleTime: 15_000,
  });
  // A failed refresh keeps the last list (`query.data` survives an error), the same rule
  // `usePresenceOf` follows: one request that did not land must not flip everyone offline.
  const online = useMemo(() => onlineIdSet(query.data), [query.data]);
  return { online, ready: query.data !== undefined };
}

/**
 * Applies pushed `presence` frames to the cached list, and re-reads it when the socket comes back
 * (frames sent while it was down are gone). Mounted **once, by the signed-in shell**, not by the
 * screens that read the list: a frame that arrives while the Friends screen is closed is applied
 * all the same, so opening it later does not show an old list.
 */
export function useFriendsOnlineFeed(): void {
  const queryClient = useQueryClient();

  useEffect(
    () => bindFriendsOnlineFeed(queryClient, { onFrame: onChatFrame, onReconnect: onChatReconnect }),
    [queryClient],
  );
}

/**
 * The wiring of `useFriendsOnlineFeed`, without React or the real socket, so the part that decides
 * what a frame does to the cache is a test and not a manual check. Returns its own unsubscribe.
 */
export function bindFriendsOnlineFeed(
  queryClient: QueryClient,
  source: {
    readonly onFrame: (listener: (frame: SocketFrame) => void) => () => void;
    readonly onReconnect: (listener: () => void) => () => void;
  },
): () => void {
  const offFrame = source.onFrame((frame) => {
    if (frame.type !== 'presence') return;
    queryClient.setQueryData<FriendsOnlineDto | undefined>(friendsOnlineQueryKey, (current) =>
      applyPresenceFrame(current, frame),
    );
  });
  const offReconnect = source.onReconnect(() => {
    void queryClient.invalidateQueries({ queryKey: friendsOnlineQueryKey });
  });
  return () => {
    offFrame();
    offReconnect();
  };
}
