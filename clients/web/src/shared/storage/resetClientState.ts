import { deleteDB } from 'idb';
import type { QueryClient } from '@tanstack/react-query';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessageActionsStore } from '@web/stores/messageActionsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import type { ClientStorage } from './clientStorage';
import { databaseName } from './indexedDbStorage';
import { forgetCacheOwner } from './staleCaches';

/**
 * How long sign-out waits for the browser to delete the database. The delete
 * waits on every open connection; T1's `blocking()` closes ours, so this is a
 * bound on a browser that never answers, not a wait anyone should see. Past
 * it, sign-out goes on: a copy left on disk is bad, a user who cannot sign
 * out is worse.
 */
const DELETE_TIMEOUT_MS = 5_000;

export interface ResetClientStateOptions {
  /** The ending user's opened storage; `null` when it was still opening, or never opened. */
  readonly storage: ClientStorage | null;
  readonly queryClient: Pick<QueryClient, 'clear'>;
  /** Whose session ended: their database is deleted by name, whether or not `storage` exists. */
  readonly previousUserId: string;
}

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
 * Disk first, memory after — also when the disk half fails — so a write that
 * raced the wipe cannot survive in memory either. `storage.wipe()` closes its
 * connection and deletes; the delete by name then covers the case with no
 * storage object at all (sign-out while it was opening, or past T2's
 * deadline), where the database would otherwise stay on disk.
 *
 * The two run one after the other, but **the delete by name always runs, even
 * when `storage.wipe()` throws** (QA-6, D-119 §19): a wipe that fails part way
 * — a transient IndexedDB error is far more likely under a full suite's load
 * than alone — must not skip the one thing standing between that failure and
 * a database left whole on disk, which is exactly the case this fallback
 * exists for. Skipping it on a thrown wipe was the bug: `await a(); await
 * b();` inside one `try` never reaches `b` once `a` rejects. A failed wipe
 * (or a failed delete) still rejects once both have been attempted: the
 * caller decides whether to go on.
 */
export async function resetClientState({
  storage,
  queryClient,
  previousUserId,
}: ResetClientStateOptions): Promise<void> {
  try {
    const wipeFailure = await attempt(() => storage?.wipe());
    const deleteFailure = await attempt(() => deleteDatabaseOf(previousUserId));
    // Only once the database is confirmed gone (Q-4): if either step failed,
    // the marker is what lets the next sign-in find and delete it (Q-2).
    if (!wipeFailure && !deleteFailure) forgetCacheOwner(previousUserId);
    if (wipeFailure) throw wipeFailure;
    if (deleteFailure) throw deleteFailure;
  } finally {
    queryClient.clear();
    useAiResultsStore.getState().reset();
    useConversationsStore.getState().reset();
    useMessagesStore.getState().reset();
    useMessageActionsStore.getState().reset();
    useReadStateStore.getState().reset();
  }
}

/** Runs `work`, returning its rejection instead of throwing — so a sibling step still runs. */
async function attempt(work: () => Promise<unknown> | undefined): Promise<unknown> {
  try {
    await work();
    return undefined;
  } catch (error) {
    return error;
  }
}

async function deleteDatabaseOf(userId: string): Promise<void> {
  // No IndexedDB (some private windows): nothing was ever written to disk.
  if (typeof indexedDB === 'undefined') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Deleting ${databaseName(userId)} timed out`)),
      DELETE_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([
      deleteDB(databaseName(userId), {
        // Every connection this app opens (`openIndexedDbStorage`) closes
        // itself on `versionchange`, so this should be rare; logged rather
        // than silent so a genuinely stuck connection (another tool, another
        // origin tab) is visible instead of just eating the timeout below.
        blocked: () => console.warn(`Deleting ${databaseName(userId)} is blocked by an open connection`),
      }),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
