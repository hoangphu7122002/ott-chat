import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { patchSearch } from './urlParams';

const CHANGE_EVENT = 'admin:urlchange';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const snapshot = () => window.location.search;
const serverSnapshot = () => '';

/** Writes the query string without adding a history entry per keystroke or click. */
export function replaceSearch(search: string): void {
  const url = `${window.location.pathname}${search}${window.location.hash}`;
  window.history.replaceState(window.history.state, '', url);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export type UrlPatch = Readonly<Record<string, string | null | undefined>>;

/** The live query string, and a way to patch it. Re-renders on back/forward and on every patch. */
export function useUrlParams(): {
  readonly params: URLSearchParams;
  readonly update: (patch: UrlPatch) => void;
} {
  const search = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const update = useCallback((patch: UrlPatch) => {
    replaceSearch(patchSearch(window.location.search, patch));
  }, []);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  return { params, update };
}

/**
 * A text box whose applied value lives in the URL. Typing is local and instant;
 * the URL (and so the query) follows `delayMs` after the last keystroke. A change
 * that came from elsewhere (a removed chip, the back button) flows back into the box.
 */
export function useUrlText(
  param: string,
  delayMs: number,
): {
  readonly text: string;
  readonly setText: (text: string) => void;
  /** What the URL holds right now: trimmed, `''` when absent. */
  readonly applied: string;
  readonly clear: () => void;
} {
  const { params, update } = useUrlParams();
  const applied = (params.get(param) ?? '').trim();
  const [text, setText] = useState(applied);
  const written = useRef(applied);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = text.trim();
      if (next === written.current) return;
      written.current = next;
      update({ [param]: next });
    }, delayMs);
    return () => clearTimeout(timer);
  }, [text, delayMs, param, update]);

  useEffect(() => {
    if (applied !== written.current) {
      written.current = applied;
      setText(applied);
    }
  }, [applied]);

  const clear = useCallback(() => {
    written.current = '';
    setText('');
    update({ [param]: null });
  }, [param, update]);

  return { text, setText, applied, clear };
}
