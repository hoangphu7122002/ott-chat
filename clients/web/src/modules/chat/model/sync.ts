import type { ConversationDto } from '@chat/contract/api/conversation';
import type { SyncPageDto } from '@chat/contract/api/sync';
import { highestKnownSeq } from './backfill';
import { merge } from './merge';
import type { ChatMessage, SentMessage } from './types';

/**
 * Delta sync (FR-9.3, D-19, D-119) — the pure half of release #10's T3. The
 * hook (`hooks/useSync.ts`) does the I/O; everything it decides is here.
 */

/**
 * Folds one `GET /sync` page into per-conversation updates, each ready for
 * `mergeMessages`. A changed message (retracted, reactions changed) comes back
 * whole, so it replaces its copy by `id` — which is what `merge` already does
 * for two `sent` messages with the same `id`. Going through `merge` here too
 * means a page that names the same message twice (changed twice while away)
 * keeps only the later one: items are oldest change first.
 *
 * A conversation the store has no messages for is still in the result. Its
 * entry is then only these messages; opening it revalidates the newest page
 * (`useMessages`), which fills the rest and sets `nextBeforeSeq`.
 */
export function foldSyncPage(page: SyncPageDto): Record<string, ChatMessage[]> {
  const byConversation: Record<string, ChatMessage[]> = {};
  for (const item of page.items) {
    const message: SentMessage = { ...item, status: 'sent' };
    byConversation[message.conversationId] = merge(byConversation[message.conversationId] ?? [], [message]);
  }
  return byConversation;
}

/**
 * Where the first sync of a device starts when no `nextSince` was ever saved:
 * the highest `seq` the client already holds, in the cache or in memory. `seq`
 * is one counter across every conversation (D-48), so that one number is
 * "everything after what I have".
 *
 * `null` when nothing is held at all. Deliberately **not** `0`: syncing from 0
 * would page through the user's whole history across every conversation —
 * exactly the full refetch D-119 exists to avoid. With nothing held there is
 * nothing to bring up to date either; the caller tries again at the next
 * trigger, by which time a screen has loaded messages to seed from.
 */
export function seedCursor(messageLists: readonly (readonly ChatMessage[])[]): number | null {
  let max = 0;
  for (const messages of messageLists) max = Math.max(max, highestKnownSeq(messages));
  return max > 0 ? max : null;
}

/**
 * Whether to ask for another page. `hasMore` alone would spin forever on a
 * server that said `hasMore` without moving `nextSince`; the cursor must move
 * forward for another request to be worth making.
 */
export function shouldFetchNextPage(since: number, page: SyncPageDto): boolean {
  return page.hasMore && page.nextSince > since;
}

/**
 * Conversations the client holds something for that the server's list no
 * longer has — removed from a group, or left, while away (release #10 §2.3).
 * Their messages must not outlive the membership.
 */
export function conversationsToDrop(
  heldConversationIds: Iterable<string>,
  listed: readonly ConversationDto[],
): string[] {
  const listedIds = new Set(listed.map((conversation) => conversation.id));
  return [...new Set(heldConversationIds)].filter((id) => !listedIds.has(id));
}
