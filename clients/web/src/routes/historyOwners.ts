/**
 * Who opened each conversation URL in this tab's history, during the session
 * that is current now (Q-12, after Q-8).
 *
 * A session that ends replaces the entry it ended on with `/` (Q-8), but the
 * router cannot delete the entries below it. Sign out lives on `/profile`, so
 * the replaced entry is `/profile`, and `/c/<the previous user's
 * conversation>` was one Back away. Fix (b) of Q-12: every `/c/<id>` the app
 * opens is tagged with the current user; **every tag is removed when the
 * session ends**; and Back or Forward onto a `/c/<id>` whose tag is missing
 * or not the current user's is replaced with `/`. So after a session end no
 * entry below is reachable, and nothing of the ended session stays in
 * `sessionStorage` (privacy-01).
 *
 * Chosen over (a), `location.replace('/')` at session end: a reload drops the
 * in-memory state but not the history entries, so Back still reaches `/c/<id>`
 * — in a fresh document, which a signed-out user then signs in on, the
 * conversation id intact. Only a rule applied when the entry is *reached* can
 * keep it off the screen.
 *
 * Tags and keys are hashes, so even the live session's map holds no raw id.
 *
 * A link followed while signed out still opens after sign-in (W-11): only a
 * traversal is checked, never a load that followed a link.
 */
export type HistoryOwners = Readonly<Record<string, string>>;

/** Enough for a long session's worth of conversations; the oldest go first. */
export const MAX_HISTORY_OWNERS = 200;

const CONVERSATION_PATH = /^\/c\/[^/]+/;

/** The tag a user's entries carry. Never the id itself. */
export function ownerTag(userId: string): string {
  return `u${fnv1a(userId)}`;
}

/** The key a conversation path is stored under, or `null` for any other path (only conversations are guarded). */
export function pathKey(pathname: string): string | null {
  const match = CONVERSATION_PATH.exec(pathname);
  return match ? `p${fnv1a(match[0])}` : null;
}

/**
 * Reaching `pathname` by Back or Forward: leave a conversation unless the
 * current user (`null`: signed out) opened it in this session. An untagged
 * one was opened by a session that has since ended, or by nobody here.
 */
export function shouldLeave(owners: HistoryOwners, pathname: string, current: string | null): boolean {
  const key = pathKey(pathname);
  if (key === null) return false;
  return current === null || owners[key] !== current;
}

/** `pathname` opened by `tag`. The most recent is last, so trimming drops the oldest. */
export function recordOwner(owners: HistoryOwners, pathname: string, tag: string): HistoryOwners {
  const key = pathKey(pathname);
  if (key === null || owners[key] === tag) return owners;

  const entries = Object.entries(owners).filter(([existing]) => existing !== key);
  entries.push([key, tag]);
  return Object.fromEntries(entries.slice(-MAX_HISTORY_OWNERS));
}

/** 32-bit FNV-1a, base 36. Not a secret: it only has to keep the raw id out of storage. */
function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
