import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiResult } from '@web/api';
import { unwrapApiResult } from '@web/api';
import { LIVE_QUERY_OPTIONS } from '@web/configs/tanstack-query.config';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { contactsQueryKey } from '@web/modules/contacts/hooks/useContacts';
import { peopleService } from '@web/modules/people/services';
import type { FriendRequestDirection } from '@web/modules/people/types';

/**
 * Server state the app goes and asks for (ADR-007 §5). Everything under
 * `['people']` is one person's view of other people, so any people mutation
 * invalidates the whole prefix — plus the contact list, which is friends
 * (D-120) and changes on accept, unfriend and block.
 */
const PEOPLE_KEY = ['people'] as const;

export const personQueryKey = (userId: string) => [...PEOPLE_KEY, 'user', userId] as const;
export const friendRequestsQueryKey = (direction: FriendRequestDirection) =>
  [...PEOPLE_KEY, 'friend-requests', direction] as const;
export const blocksQueryKey = [...PEOPLE_KEY, 'blocks'] as const;
/**
 * "People you may know" (D-160). Its own root, not under `['people']`: sending a
 * request from the list must leave the row on screen saying "Request sent", and
 * the server stops suggesting that person the moment it is sent, so a refetch
 * would make the row vanish instead. Everything else that changes who is
 * suggestable (accept, unfriend, block, unblock) refreshes it.
 */
export const suggestionsQueryKey = ['suggestions'] as const;

export function usePersonQuery(userId: string) {
  return useQuery({
    ...LIVE_QUERY_OPTIONS,
    queryKey: personQueryKey(userId),
    queryFn: () => peopleService.getUser(userId).then(unwrapApiResult),
    // A 404 is an answer, not a blip: retrying it three times only delays saying so.
    retry: false,
  });
}

export function useFriendRequestsQuery(direction: FriendRequestDirection) {
  return useQuery({
    ...LIVE_QUERY_OPTIONS,
    queryKey: friendRequestsQueryKey(direction),
    queryFn: () => peopleService.listFriendRequests(direction).then(unwrapApiResult),
  });
}

/**
 * Not live-polled, unlike the lists around it: suggestions change slowly and the
 * server meters the query (`identity.suggestions`). The default `staleTime` is
 * what refreshes it on a later visit.
 */
export function usePeopleSuggestionsQuery() {
  return useQuery({
    queryKey: suggestionsQueryKey,
    queryFn: () => peopleService.listSuggestions().then(unwrapApiResult),
  });
}

/**
 * My friend QR token (D-175, FR-1.17). Never stale on its own — it changes only when
 * I regenerate it, which writes the new value straight into the cache — and never
 * re-fetched on focus, so the QR on screen does not flicker.
 */
export const myQrQueryKey = [...PEOPLE_KEY, 'my-qr'] as const;

export function useMyQrQuery() {
  return useQuery({
    queryKey: myQrQueryKey,
    queryFn: () => peopleService.getMyQr().then(unwrapApiResult),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

/** Regenerate: the old QR stops working at once, and the screen shows the new one. */
export function useRotateMyQr() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => peopleService.rotateMyQr().then(unwrapApiResult),
    onSuccess: (qr) => queryClient.setQueryData(myQrQueryKey, qr),
  });
}

/**
 * Whose QR a scanned or pasted link names. Not under `['people']`: a scan is a
 * one-off lookup, and a mutation's blanket invalidation must not re-run it. A 404 is
 * the answer ("this link does not work"), so no retry.
 */
export function useUserByQrQuery(token: string) {
  return useQuery({
    queryKey: ['qr-profile', token] as const,
    queryFn: () => peopleService.getUserByQr(token).then(unwrapApiResult),
    retry: false,
    staleTime: 0,
  });
}

export function useBlocksQuery() {
  return useQuery({
    ...LIVE_QUERY_OPTIONS,
    queryKey: blocksQueryKey,
    queryFn: () => peopleService.listBlocks().then(unwrapApiResult),
  });
}

/** `GET /conversations?commonWith=` — groups both of you are in now (D-120, B3). */
export function useGroupsInCommonQuery(userId: string) {
  const chatService = useChatService();
  return useQuery({
    queryKey: [...PEOPLE_KEY, 'in-common', userId] as const,
    queryFn: () => chatService.listConversationsInCommonWith(userId).then(unwrapApiResult),
  });
}

/**
 * One mutation shape for every people action: the argument is an id (a user's
 * or a request's), and success refreshes everything a friendship can change.
 */
function usePeopleMutation<T>(
  call: (id: string) => Promise<ApiResult<T>>,
  {
    refreshOnError = false,
    refreshSuggestions = true,
  }: { readonly refreshOnError?: boolean; readonly refreshSuggestions?: boolean } = {},
) {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: PEOPLE_KEY });
    void queryClient.invalidateQueries({ queryKey: contactsQueryKey });
    if (refreshSuggestions) void queryClient.invalidateQueries({ queryKey: suggestionsQueryKey });
  };
  return useMutation({
    mutationFn: (id: string) => call(id).then(unwrapApiResult),
    onSuccess: refresh,
    // BUG-005: a request is keyed by its id, so one cancelled and re-sent by the
    // other side is a different row, and the screen still holds the old id, which
    // can never succeed. Failing is the signal that the list is stale: re-read it,
    // so the old row goes and the new one appears (the page says so in words).
    ...(refreshOnError ? { onError: refresh } : {}),
  });
}

export const useSendFriendRequest = () =>
  usePeopleMutation((userId) => peopleService.sendFriendRequest(userId), { refreshSuggestions: false });
export const useAcceptFriendRequest = () =>
  usePeopleMutation((requestId) => peopleService.acceptFriendRequest(requestId), { refreshOnError: true });
export const useDeclineFriendRequest = () =>
  usePeopleMutation((requestId) => peopleService.declineFriendRequest(requestId), { refreshOnError: true });
export const useCancelFriendRequest = () =>
  usePeopleMutation((requestId) => peopleService.cancelFriendRequest(requestId), { refreshOnError: true });
export const useUnfriend = () => usePeopleMutation((userId) => peopleService.unfriend(userId));
export const useBlock = () => usePeopleMutation((userId) => peopleService.block(userId));
export const useUnblock = () => usePeopleMutation((userId) => peopleService.unblock(userId));
