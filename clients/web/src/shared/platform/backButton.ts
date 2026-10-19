import { lazyListener, resolveAppDeps } from './appPlugin';
import type { AppPluginDeps } from './appPlugin';

export type BackAction = 'back' | 'home' | 'minimize';

export interface BackState {
  pathname: string;
  canGoBack: boolean;
}

/**
 * K2: what the Android hardware back button does, as a pure decision.
 *
 *  - at the root (`/`): minimize the app, as a launcher-level Back would; "back"
 *    from the root would only wander into earlier screens of the same session.
 *  - elsewhere with history: go back in router history.
 *  - elsewhere with no history (a deep link was the first entry): go to `/`,
 *    never close the app from inside a thread.
 */
export function decideBack({ pathname, canGoBack }: BackState): BackAction {
  if (pathname === '/') return 'minimize';
  return canGoBack ? 'back' : 'home';
}

/**
 * Registers `handler` for the hardware back button; returns the unsubscribe.
 * A no-op on the web: there is no such button, and a browser's own Back is
 * untouched.
 */
export function onBackButton(handler: () => void, deps: AppPluginDeps = {}): () => void {
  const { isNative, loadApp } = resolveAppDeps(deps);
  if (!isNative()) return () => undefined;
  return lazyListener(() => loadApp().then((app) => app.addListener('backButton', handler)));
}

/** Minimizes the app (Android). Resolves quietly where the platform has no such thing. */
export async function minimizeApp(deps: AppPluginDeps = {}): Promise<void> {
  const { isNative, loadApp } = resolveAppDeps(deps);
  if (!isNative()) return;
  try {
    await (await loadApp()).minimizeApp();
  } catch {
    // iOS and unsupported hosts: nothing to minimize.
  }
}
