/**
 * A per-conversation unsent message, kept in `localStorage` so a reload or a
 * trip to another thread does not eat what the reader was typing.
 *
 * Storage is injected and every access is guarded: `localStorage` throws in a
 * private window, with site data blocked, or when the quota is full, and a
 * composer that crashes because it could not remember a draft is worse than
 * one that forgets it.
 */
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIX = 'ott.draft.';

export function draftKey(conversationId: string): string {
  return `${PREFIX}${conversationId}`;
}

/** The browser's storage, or `null` when even reaching for it throws. */
export function browserDraftStorage(): DraftStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadDraft(storage: DraftStorage | null, conversationId: string): string {
  if (storage === null) return '';
  try {
    return storage.getItem(draftKey(conversationId)) ?? '';
  } catch {
    return '';
  }
}

/** Saves `body`; an empty (or whitespace-only) draft removes the entry instead of storing nothing. */
export function saveDraft(storage: DraftStorage | null, conversationId: string, body: string): void {
  if (storage === null) return;
  try {
    if (body.trim() === '') storage.removeItem(draftKey(conversationId));
    else storage.setItem(draftKey(conversationId), body);
  } catch {
    // Full or blocked: the draft is a convenience, not state anyone depends on.
  }
}

export function clearDraft(storage: DraftStorage | null, conversationId: string): void {
  if (storage === null) return;
  try {
    storage.removeItem(draftKey(conversationId));
  } catch {
    // See saveDraft.
  }
}
