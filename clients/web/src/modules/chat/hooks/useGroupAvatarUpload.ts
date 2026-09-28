import { useMemo } from 'react';
import type { AvatarTarget } from '@web/shared/upload';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useChatService } from './useChatService';

/**
 * A group's avatar (D-122, FR-2.6, owner only): the two calls `AvatarPicker`
 * drives, and what to do once both succeeded.
 *
 * `refresh` re-reads the conversation list rather than patching the store: the
 * server turns the key into the public URL, so only the server knows the new
 * `avatarUrl`. Without it the list row, the thread header and the drawer would
 * wait for the next sync to show the picture you just chose.
 */
export function useGroupAvatarUpload(conversationId: string) {
  const chatService = useChatService();
  const setConversations = useConversationsStore((state) => state.setConversations);

  return useMemo(() => {
    const target: AvatarTarget = {
      requestUploadUrl: (request) => chatService.getGroupAvatarUploadUrl(conversationId, request),
      setAvatar: (avatarKey) => chatService.setGroupAvatar(conversationId, avatarKey),
    };
    const refresh = () => {
      void chatService.listConversations().then((result) => {
        if (result.ok) setConversations(result.value);
      });
    };
    return { target, refresh };
  }, [chatService, conversationId, setConversations]);
}
