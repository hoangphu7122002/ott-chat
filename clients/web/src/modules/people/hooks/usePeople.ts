import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiResult } from '@web/api';
import { unwrapApiResult } from '@web/api';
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

export function usePersonQuery(userId: string) {
  return useQuery({
    queryKey: personQueryKey(userId),
    queryFn: () => peopleService.getUser(userId).then(unwrapApiResult),
    // A 404 is an answer, not a blip: retrying it three times only delays saying so.
    retry: false,
  });
}

export function useFriendRequestsQuery(direction: FriendRequestDirection) {
  return useQuery({
    queryKey: friendRequestsQueryKey(direction),
    queryFn: () => peopleService.listFriendRequests(direction).then(unwrapApiResult),
  });
}

export function useBlocksQuery() {
  return useQuery({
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
function usePeopleMutation<T>(call: (id: string) => Promise<ApiResult<T>>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => call(id).then(unwrapApiResult),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PEOPLE_KEY });
      void queryClient.invalidateQueries({ queryKey: contactsQueryKey });
    },
  });
}

export const useSendFriendRequest = () =>
  usePeopleMutation((userId) => peopleService.sendFriendRequest(userId));
export const useAcceptFriendRequest = () =>
  usePeopleMutation((requestId) => peopleService.acceptFriendRequest(requestId));
export const useDeclineFriendRequest = () =>
  usePeopleMutation((requestId) => peopleService.declineFriendRequest(requestId));
export const useCancelFriendRequest = () =>
  usePeopleMutation((requestId) => peopleService.cancelFriendRequest(requestId));
export const useUnfriend = () => usePeopleMutation((userId) => peopleService.unfriend(userId));
export const useBlock = () => usePeopleMutation((userId) => peopleService.block(userId));
export const useUnblock = () => usePeopleMutation((userId) => peopleService.unblock(userId));
