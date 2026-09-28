import { deleteDB } from 'idb';
import type { ClientStorage } from './clientStorage';
import { databaseName, openClientStorage } from './indexedDbStorage';

/**
 * Every cache database is named `ott-chat-cache:<userId>`; this is that prefix,
 * taken from the one definition of the name rather than spelled a second time.
 */
const CACHE_DATABASE_PREFIX = databaseName('');

/**
 * The id of the user whose cache this browser last opened — an id only, no
 * data, so it is no more sensitive than the session token beside it. Read
 * only where `indexedDB.databases()` does not exist and the database names
 * cannot be listed.
 */
export const CACHE_OWNER_KEY = 'ott.cache.owner';

/** Same bound, same reason, as sign-out's delete (T5b): a stuck browser must not stop sign-in. */
const DELETE_TIMEOUT_MS = 5_000;

/**
 * Deletes every user's cache database except `userId`'s (D-119, Q-2).
 *
 * Sign-out deletes the signed-out user's database, but only a sign-out this
 * tab saw. A session can also just end — it expires, the tab reloads without
 * it, `localStorage` is cleared — and then the next user to sign in would find
 * the previous one's messages still on disk under theirs. So the check also
 * runs where a storage is about to open: any cache that is not the signing-in
 * user's is left over, and goes.
 *
 * Safe because one browser profile holds one Supabase session per origin: two
 * users are never signed in here at once, so no other cache is in use by
 * anyone who should keep it. Never throws — a cache it could not delete must
 * not stop the user from signing in.
 */
export async function deleteOtherUsersCaches(userId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const names = await staleCacheNames(userId);
    await withTimeout(Promise.all(names.map((name) => deleteDB(name))));
  } catch (error) {
    console.warn('Could not delete a previous user’s cache', error);
  }
  writeCacheOwner(userId);
}

/** `openClientStorage`, after the caches that are not `userId`'s are gone. What the provider opens with. */
export async function openOwnClientStorage(userId: string): Promise<ClientStorage> {
  await deleteOtherUsersCaches(userId);
  return openClientStorage(userId);
}

async function staleCacheNames(userId: string): Promise<string[]> {
  const own = databaseName(userId);
  if (typeof indexedDB.databases === 'function') {
    const databases = await indexedDB.databases();
    return databases
      .map((database) => database.name)
      .filter((name): name is string => name !== undefined && name.startsWith(CACHE_DATABASE_PREFIX))
      .filter((name) => name !== own);
  }
  // No way to list them: the one this browser is known to have opened last.
  const previous = readCacheOwner();
  return previous !== null && previous !== userId ? [databaseName(previous)] : [];
}

async function withTimeout(work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Deleting a previous cache timed out')), DELETE_TIMEOUT_MS);
  });
  try {
    await Promise.race([work, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

// `localStorage` can be missing (tests, some webviews) or throw (blocked
// storage); the marker is a fallback, so either just means "unknown".
function readCacheOwner(): string | null {
  try {
    return globalThis.localStorage?.getItem(CACHE_OWNER_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeCacheOwner(userId: string): void {
  try {
    globalThis.localStorage?.setItem(CACHE_OWNER_KEY, userId);
  } catch {
    // Fallback only; see `readCacheOwner`.
  }
}

/**
 * Removes the cache-owner marker once `userId`'s database is gone: sign-out
 * (T5, Q-4), so the device keeps no record of who used it last. Only when the
 * marker names `userId`: another user's marker is what lets Q-2's fallback
 * delete *their* database later. A session lost without a sign-out never gets
 * here, so its marker stays for exactly that fallback.
 */
export function forgetCacheOwner(userId: string): void {
  try {
    if (readCacheOwner() === userId) globalThis.localStorage?.removeItem(CACHE_OWNER_KEY);
  } catch {
    // Fallback only; see `readCacheOwner`.
  }
}
