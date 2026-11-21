import { lazyListener, resolveAppDeps } from './appPlugin';
import type { AppPluginDeps } from './appPlugin';

/**
 * K2: the two URL shapes that open a conversation in the native app.
 *
 *   ottchat://c/<id>                      custom scheme
 *   https://chat.phufamily.com/c/<id>     app link / universal link
 *
 * Parsed by pattern rather than `new URL`: the custom scheme is not a "special"
 * scheme, and WebViews disagree about where `c` ends up (host or pathname).
 * Anything else (another host, another path, an empty or odd-looking id) is
 * `null`, so a crafted link can only ever land on `/c/<safe id>`.
 */
const DEEP_LINK = /^(?:ottchat:\/\/c|https:\/\/chat\.phufamily\.com\/c)\/([^/?#]+)\/?(?:[?#].*)?$/i;
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The conversation id a deep link names, or `null` when it is not one of ours. */
export function parseDeepLink(url: string): string | null {
  const match = DEEP_LINK.exec(url.trim());
  const raw = match?.[1];
  if (raw === undefined) return null;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return SAFE_ID.test(id) ? id : null;
}

/**
 * The in-app path for a conversation id that arrived as untyped data (a push notification's
 * payload, D-189), or `null` when it is not an id this app could have made. The same safety rule as
 * `parseDeepLink`: a crafted payload can only ever land on `/c/<safe id>`.
 */
export function safeConversationPath(id: unknown): string | null {
  return typeof id === 'string' && SAFE_ID.test(id) ? conversationPath(id) : null;
}

/** The in-app path for a conversation. */
export function conversationPath(conversationId: string): string {
  return `/c/${encodeURIComponent(conversationId)}`;
}

/**
 * Calls `handler` with every URL the OS hands the app: ones that arrive while it
 * runs (`appUrlOpen`) and the one it was cold-started with (`getLaunchUrl`).
 * Returns the unsubscribe. A no-op on the web.
 */
export function onAppUrlOpen(handler: (url: string) => void, deps: AppPluginDeps = {}): () => void {
  const { isNative, loadApp } = resolveAppDeps(deps);
  if (!isNative()) return () => undefined;

  let stopped = false;
  const unsubscribe = lazyListener(async () => {
    const app = await loadApp();
    const registered = await app.addListener('appUrlOpen', ({ url }) => handler(url));
    const launch = await app.getLaunchUrl().catch(() => undefined);
    if (launch?.url && !stopped) handler(launch.url);
    return registered;
  });
  return () => {
    stopped = true;
    unsubscribe();
  };
}
