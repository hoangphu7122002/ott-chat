/**
 * D-190, layer 2: the installed app's icon badge (`navigator.setAppBadge`).
 *
 * Only an installed PWA has the API (desktop Chrome/Edge, Android Chrome, iOS 16.4+ with
 * the app on the Home Screen); a browser tab does not, so everything is feature-detected
 * and a rejection is swallowed — the badge is a nicety. 0 clears it rather than drawing "0".
 */
export interface BadgeNavigator {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
}

export function applyAppBadge(count: number, nav: BadgeNavigator = navigator): void {
  try {
    const call = count > 0 ? nav.setAppBadge?.(Math.floor(count)) : nav.clearAppBadge?.();
    call?.catch(() => undefined);
  } catch {
    // A synchronous throw (a locked-down webview): same answer.
  }
}
