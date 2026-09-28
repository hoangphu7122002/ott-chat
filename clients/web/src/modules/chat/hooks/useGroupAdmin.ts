import { useCallback, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { ApiResult } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useReadStateStore } from '@web/stores/readStateStore';
import { useChatService } from './useChatService';

/**
 * Re-reads what a group change alters: the members page (into
 * `readStateStore`, the one place members live), the conversation list (name,
 * owner, preview) and, when asked, the newest page of the thread.
 *
 * The system line is a message, so other devices get it through history,
 * `/sync` and the socket (D-121). The device that made the change does not
 * wait for those. It reads the newest page right away and merges it, so "You
 * renamed the group" shows as soon as the rename returns. That's the same
 * `merge`, so a copy that also arrives over the socket lands once.
 */
export function useRefreshGroup() {
  const chatService = useChatService();
  const setMembers = useReadStateStore((state) => state.setMembers);
  const setConversations = useConversationsStore((state) => state.setConversations);
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);

  return useCallback(
    async (conversationId: string, options: { readonly withMessages?: boolean } = {}) => {
      const [members, conversations, page] = await Promise.all([
        chatService.listMembers(conversationId),
        chatService.listConversations(),
        options.withMessages === true ? chatService.getMessages(conversationId, null, NEWEST_PAGE) : null,
      ]);
      if (members.ok) setMembers(conversationId, members.value.items, members.value.formerMembers);
      if (conversations.ok) setConversations(conversations.value);
      if (page?.ok === true) {
        const sent: SentMessage[] = page.value.items.map((item) => ({ ...item, status: 'sent' }));
        mergeMessages(conversationId, sent);
      }
    },
    [chatService, setMembers, setConversations, mergeMessages],
  );
}

/** Enough to hold the line a change just wrote, and whatever landed beside it. */
const NEWEST_PAGE = 25;

export interface GroupAdmin {
  /** Which action is in flight, e.g. `remove:<userId>`. One at a time. */
  readonly pending: string | null;
  readonly error: FailureText | null;
  readonly clearError: () => void;
  readonly rename: (name: string) => Promise<boolean>;
  readonly remove: (userId: string) => Promise<boolean>;
  readonly makeOwner: (userId: string) => Promise<boolean>;
  readonly leave: () => Promise<boolean>;
  /**
   * `addMember` takes one user per call (T0b), so this calls it once per
   * person, in order, and stops at the first failure. It returns how many got
   * in, so the picker can say "Added 2 of 3".
   */
  readonly addMany: (userIds: readonly string[]) => Promise<{ added: number; error: FailureText | null }>;
}

/** The owner's and a member's group actions (FR-2.3–2.7), each followed by a refresh. */
export function useGroupAdmin(conversationId: string): GroupAdmin {
  const chatService = useChatService();
  const refresh = useRefreshGroup();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<FailureText | null>(null);

  const run = useCallback(
    async (label: string, call: () => Promise<ApiResult<void>>, refreshAfter = true): Promise<boolean> => {
      setPending(label);
      setError(null);
      const result = await call();
      setPending(null);
      if (!result.ok) {
        setError(apiErrorText(result.error));
        return false;
      }
      if (refreshAfter) await refresh(conversationId, { withMessages: true });
      return true;
    },
    [conversationId, refresh],
  );

  const addMany = useCallback(
    async (userIds: readonly string[]) => {
      setPending('add');
      setError(null);
      let added = 0;
      let failure: FailureText | null = null;
      for (const userId of userIds) {
        const result = await chatService.addMember(conversationId, userId);
        if (!result.ok) {
          failure = apiErrorText(result.error);
          break;
        }
        added += 1;
      }
      setPending(null);
      if (added > 0) await refresh(conversationId, { withMessages: true });
      return { added, error: failure };
    },
    [chatService, conversationId, refresh],
  );

  return {
    pending,
    error,
    clearError: () => setError(null),
    rename: (name) => run('rename', () => chatService.renameGroup(conversationId, name.trim())),
    remove: (userId) => run(`remove:${userId}`, () => chatService.removeMember(conversationId, userId)),
    makeOwner: (userId) => run(`owner:${userId}`, () => chatService.transferOwner(conversationId, userId)),
    // After leaving, this conversation's members are no longer ours to read;
    // only the list is refreshed, by the caller once it has navigated away.
    leave: () => run('leave', () => chatService.leaveConversation(conversationId), false),
    addMany,
  };
}
