import { useSyncExternalStore } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void): () => void {
  const list = globalThis.matchMedia?.(QUERY);
  if (list === undefined) return () => undefined;
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

const getSnapshot = (): boolean => globalThis.matchMedia?.(QUERY).matches ?? false;

/**
 * Whether the person asked the system for less motion. The live level bars read
 * it: with it set they stop moving and draw one static row, because bars that
 * jump a dozen times a second are exactly what the setting exists to remove.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
