import { useEffect } from 'react';

/** Below this, a shrunken visual viewport is a browser toolbar, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * Whether the on-screen keyboard is covering the page, and how tall the part
 * still visible is. Pure so the decision is testable without a browser.
 *
 * - `scale > 1` is a pinch zoom: the visual viewport shrinks then too, and
 *   shrinking the app to it would trap a low-vision user inside a tiny layout.
 * - A small difference is the URL bar collapsing, which `100%` already tracks.
 *
 * Returns the height to pin the app to, or `null` to leave it to CSS.
 */
export function keyboardAwareHeight(
  layoutHeight: number,
  visualHeight: number,
  scale: number,
): number | null {
  if (scale > 1.01) return null;
  return layoutHeight - visualHeight > KEYBOARD_MIN_PX ? visualHeight : null;
}

/**
 * Keeps the composer above the on-screen keyboard on iOS Safari.
 *
 * Chrome on Android resizes the layout viewport when the keyboard opens
 * (`interactive-widget=resizes-content` in `index.html`), so `height: 100%`
 * already follows it. iOS Safari does not support that: the keyboard overlays
 * the page and only the *visual* viewport shrinks, which leaves a bottom-pinned
 * composer behind the keys. This publishes the visible height as `--app-vh`,
 * which `styles/index.css` gives to `#root`, and pins the page back to the top
 * because iOS pans the layout viewport to reveal the focused field.
 */
export function useVisualViewportHeight(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (viewport === null) return;
    // A desktop has no on-screen keyboard. A window resize, a display change or a zoom there can
    // leave the visual viewport shorter than the layout one, and pinning #root to it shrinks the
    // whole app to a strip with grey below. Only a touch device can have a keyboard covering the page.
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const root = document.documentElement;

    const apply = () => {
      const height = keyboardAwareHeight(window.innerHeight, viewport.height, viewport.scale);
      if (height === null) {
        root.style.removeProperty('--app-vh');
        root.removeAttribute('data-keyboard');
        return;
      }
      root.style.setProperty('--app-vh', `${height}px`);
      // The keyboard now covers the home-indicator strip, so the composer drops its bottom inset.
      root.setAttribute('data-keyboard', '');
      if (viewport.offsetTop !== 0) window.scrollTo(0, 0);
    };

    apply();
    viewport.addEventListener('resize', apply);
    viewport.addEventListener('scroll', apply);
    return () => {
      viewport.removeEventListener('resize', apply);
      viewport.removeEventListener('scroll', apply);
      root.style.removeProperty('--app-vh');
      root.removeAttribute('data-keyboard');
    };
  }, []);
}
