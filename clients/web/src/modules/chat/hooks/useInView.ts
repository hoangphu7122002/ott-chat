import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * `true` while the element is on (or within `rootMargin` of) the screen.
 * `once` latches it: a thumbnail asks for its signed URL the first time it
 * scrolls near, and never again after it scrolls away.
 *
 * Without `IntersectionObserver` (old engines, jsdom) everything counts as in
 * view, which is the eager behaviour the thread already has.
 */
export function useInView<T extends Element>(options: { once?: boolean; rootMargin?: string } = {}) {
  const { once = false, rootMargin = '200px' } = options;
  const [inView, setInView] = useState(false);
  const [node, setNode] = useState<T | null>(null);
  const latched = useRef(false);

  const ref = useCallback((element: T | null) => setNode(element), []);

  useEffect(() => {
    if (node === null) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (latched.current) return;
        if (visible && once) latched.current = true;
        setInView(visible);
      },
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, once, rootMargin]);

  return [ref, inView] as const;
}
