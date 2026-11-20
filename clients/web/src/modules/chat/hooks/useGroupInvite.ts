import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import type { CreateGroupInviteRequest } from '@chat/contract/api/group-invite';
import { useChatService } from './useChatService';

/**
 * A group's invite link, for its owner (F2, FR-2.12, D-176).
 *
 * What the server keeps is a hash, so a query can only ever say *that* a link
 * exists, its terms and its use count — never the token. The token is in the reply
 * of the one call that makes it, and **the caller holds it in component state, not
 * here**: a secret does not belong in a cache that outlives the screen. So `create`
 * returns the token to its caller and writes only the token-free view into the cache.
 * (Only `profile`, `contacts` and `statistics` are persisted to the browser; this is not.)
 */
export const groupInviteQueryKey = (conversationId: string) => ['group-invite', conversationId] as const;

export function useGroupInviteQuery(conversationId: string, enabled: boolean) {
  const chatService = useChatService();
  return useQuery({
    queryKey: groupInviteQueryKey(conversationId),
    queryFn: () => chatService.getGroupInvite(conversationId).then(unwrapApiResult),
    enabled,
    // Nothing about the link is worth keeping once the drawer is closed.
    gcTime: 0,
  });
}

export function useCreateGroupInvite(conversationId: string) {
  const chatService = useChatService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateGroupInviteRequest) =>
      chatService.createGroupInvite(conversationId, request).then(unwrapApiResult),
    onSuccess: (created) => {
      const { token: _secret, ...view } = created;
      void _secret;
      queryClient.setQueryData(groupInviteQueryKey(conversationId), { invite: view });
    },
  });
}

export function useRevokeGroupInvite(conversationId: string) {
  const chatService = useChatService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => chatService.revokeGroupInvite(conversationId).then(unwrapApiResult),
    onSuccess: () => queryClient.setQueryData(groupInviteQueryKey(conversationId), { invite: null }),
  });
}
