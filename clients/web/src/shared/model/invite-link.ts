import { looksLikeUrlToken } from '@ott/kernel';
import { FRIEND_QR_LINK_PATH } from '@identity/contract/api/qr';
import { GROUP_INVITE_LINK_PATH } from '@chat/contract/api/group-invite';

/**
 * The two links this app hands out (F1 FR-1.17, F2 FR-2.12; D-175, D-176):
 *
 *   https://<web origin>/add/<token>    a person's QR — opens their profile
 *   https://<web origin>/join/<token>   a group's invite link — joins the group
 *
 * One place builds them and one place reads them back, so the QR drawn on one
 * phone and the scanner, the paste box, the browser route and the native deep
 * link on another cannot disagree about what a link is. Pure (ADR-007 §1): no
 * React, no DOM, no network.
 */

export type InviteLinkKind = 'friend' | 'group';

export interface InviteLink {
  readonly kind: InviteLinkKind;
  readonly token: string;
}

const PATHS: Readonly<Record<InviteLinkKind, string>> = {
  friend: FRIEND_QR_LINK_PATH,
  group: GROUP_INVITE_LINK_PATH,
};

/**
 * The production web address: what a link names when the app itself has no
 * address of its own to name — the packaged Android app runs on `https://localhost`.
 */
export const DEFAULT_PUBLIC_WEB_ORIGIN = 'https://chat.phufamily.com';

/** Origins that are an app shell talking to itself, never somewhere another phone can open. */
const SHELL_ORIGINS: ReadonlySet<string> = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

/**
 * The origin a shared link carries.
 *
 * 1. `configured` (`VITE_PUBLIC_WEB_URL`), when it is an http(s) address;
 * 2. else the page's own origin, when it is a real address — a browser on the
 *    deployed site, or a dev server (so a link made in `make dev` opens in `make dev`);
 * 3. else (the native shell, whose origin is `https://localhost`) the production address.
 */
export function publicWebOrigin(configured: string | undefined, pageOrigin: string | undefined): string {
  const fromConfig = httpOrigin(configured);
  if (fromConfig !== null) return fromConfig;
  const page = httpOrigin(pageOrigin);
  if (page !== null && !SHELL_ORIGINS.has(page)) return page;
  return DEFAULT_PUBLIC_WEB_ORIGIN;
}

function httpOrigin(value: string | undefined): string | null {
  if (value === undefined || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
}

/** `https://<origin>/add/<token>` or `/join/<token>`. The token is URL-safe, so it needs no escaping. */
export function buildInviteLink(origin: string, link: InviteLink): string {
  return `${origin.replace(/\/+$/, '')}${PATHS[link.kind]}${link.token}`;
}

/** The in-app route for a link: where the router, a scan and a native deep link all go. */
export function inviteRoutePath(link: InviteLink): string {
  return `${PATHS[link.kind]}${link.token}`;
}

/**
 * An OS-delivered URL (`appUrlOpen`) is stricter than a pasted one: only the custom
 * scheme and our own production host become a route, so another site's link can never
 * steer the app. Same shapes as `parseInviteLink`, minus "any host".
 */
export function parseOwnedInviteLink(url: string): InviteLink | null {
  const text = url.trim();
  const owned = /^ottchat:\/\//i.test(text) || text.toLowerCase().startsWith(`${DEFAULT_PUBLIC_WEB_ORIGIN}/`);
  return owned ? parseInviteLink(text) : null;
}

/** `ottchat://add|join/<token>`: the same link in the custom scheme the Android app registers, for "Open in app". */
export function buildAppInviteLink(link: InviteLink): string {
  return `ottchat:/${PATHS[link.kind]}${link.token}`;
}

const SEGMENT_KIND: Readonly<Record<string, InviteLinkKind>> = {
  add: 'friend',
  join: 'group',
};

/**
 * Reads whatever a person pasted, or a scanner decoded, back into a link — or
 * `null`. Accepted: a full `https://<any host>/add|join/<token>` (the host is not
 * checked: a link from another environment simply resolves to "not found"), the
 * custom-scheme `ottchat://add|join/<token>`, and the bare path `/add|join/<token>`.
 *
 * Refused: anything else, including a bare token (it would not say whether it
 * is a person or a group), a token of the wrong shape, extra path segments, and
 * any scheme but http(s) and ours — a `javascript:` or `data:` string can never
 * become a route. Trailing `?query`, `#fragment` and `/` are ignored.
 */
export function parseInviteLink(input: string): InviteLink | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 2048) return null;

  const match = /^(?:https?:\/\/[^/?#\s]+|ottchat:\/\/)?\/?(add|join)\/([^/?#\s]+)\/?(?:[?#].*)?$/i.exec(
    text,
  );
  const segment = match?.[1]?.toLowerCase();
  const token = match?.[2];
  if (segment === undefined || token === undefined) return null;

  // A path with no scheme must start with a slash; "add/<token>" alone is too easily something else.
  const hasScheme = /^(?:https?:\/\/|ottchat:\/\/)/i.test(text);
  if (!hasScheme && !text.startsWith('/')) return null;

  const kind = SEGMENT_KIND[segment];
  return kind !== undefined && looksLikeUrlToken(token) ? { kind, token } : null;
}
