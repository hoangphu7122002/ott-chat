import type { QueryClient } from '@tanstack/react-query';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import type { ClientStorage } from './clientStorage';

/**
 * Ends one user's session on this device (D-119, release #10 T5): deletes
 * their storage, forgets every query and empties every store — so the next
 * person on this browser starts from nothing, not from the last one's list.
 *
 * Runs on sign-out and when a different user signs in in the same tab. The
 * in-memory half fixes a bug older than D-119: the stores outlived a
 * sign-out, and the next user saw the previous one's conversations until
 * their own list arrived.
 *
 * The wipe is awaited first, and memory is reset after it — also when it
 * fails — so a write that raced the wipe cannot survive in memory either.
 * A failed wipe still rejects: the caller decides whether to go on.
 */
export async function resetClientState(
  storage: ClientStorage | null,
  queryClient: Pick<QueryClient, 'clear'>,
): Promise<void> {
  try {
    await storage?.wipe();
  } finally {
    queryClient.clear();
    useConversationsStore.getState().reset();
    useMessagesStore.getState().reset();
    useReadStateStore.getState().reset();
  }
}
