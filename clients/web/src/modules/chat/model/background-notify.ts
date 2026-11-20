import { oneLinePreview } from '@web/modules/chat/model/preview';
import { APP_TITLE } from '@web/modules/chat/model/tab-title';

/**
 * D-190, layer 3: when does a pushed message become an OS notification.
 *
 * Pure on purpose — every input is passed in, so "hidden vs visible, muted, blocked, own
 * message, the open thread, a sync replay" are one-line tests instead of a tab put in the
 * background by hand. The hook (`useBackgroundNotifications`) only gathers the inputs.
 */

/**
 * A live frame reaches the socket within seconds of the INSERT. Anything older than this
 * came from a replay (a reconnect that re-sent, a buffered frame) and is history, not news.
 * Generous, because the server's clock and the device's may differ by minutes.
 */
export const MAX_LIVE_AGE_MS = 5 * 60 * 1000;

export const NOTIFICATION_PREVIEW_MAX = 100;

export interface NotifiableMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly senderDisplayName: string | null;
  readonly kind: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface NotifyInput {
  /** `live` = a socket `message` frame. `sync` = delta sync / backfill / history: never notifies. */
  readonly source: 'live' | 'sync';
  readonly message: NotifiableMessage;
  readonly myUserId: string | null;
  /** The conversation row says muted (FR-8.1). A conversation the store has not met is not muted. */
  readonly conversationMuted: boolean;
  readonly blockedUserIds: ReadonlySet<string>;
  /** `document.visibilityState === 'hidden'`. */
  readonly tabHidden: boolean;
  /** `document.hasFocus()` — false for a visible window the user has clicked away from. */
  readonly windowFocused: boolean;
  /** The conversation the route currently names, or `null` off a thread. */
  readonly openConversationId: string | null;
  readonly nowMs: number;
  /** This message id already produced a notification. */
  readonly alreadyNotified: boolean;
}

export function shouldNotify(input: NotifyInput): boolean {
  const { message } = input;
  if (input.source !== 'live') return false;
  if (input.alreadyNotified) return false;
  // Someone else's words only: our own other device sent this one.
  if (input.myUserId === null || message.senderId === input.myUserId) return false;
  // A group change is a line in the thread, not a message to be told about.
  if (message.kind === 'system') return false;
  if (input.conversationMuted) return false;
  if (input.blockedUserIds.has(message.senderId)) return false;

  const age = input.nowMs - Date.parse(message.createdAt);
  if (Number.isFinite(age) && age > MAX_LIVE_AGE_MS) return false;

  // The user is looking at the app: the thread or the badge already says so.
  const backgrounded = input.tabHidden || !input.windowFocused;
  if (!backgrounded) return false;
  // Visible but not focused (a second monitor) and reading this very thread: no need.
  const readingIt = !input.tabHidden && input.openConversationId === message.conversationId;
  return !readingIt;
}

export interface NotificationContent {
  readonly title: string;
  readonly body: string;
  /** Same tag for one conversation, so a burst replaces the previous one instead of stacking. */
  readonly tag: string;
}

/**
 * Title is the sender, body is a one-line preview of at most 100 characters — or the neutral
 * `newMessageLabel` when previews are off, or the message is not text (a lock screen should
 * not say more than the person agreed to).
 */
export function notificationContent(
  message: NotifiableMessage,
  options: { readonly showPreview: boolean; readonly newMessageLabel: string },
): NotificationContent {
  const name = message.senderDisplayName?.trim();
  const previewable = options.showPreview && (message.kind === 'text' || message.kind === 'poll');
  const preview = previewable ? oneLinePreview(message.body, NOTIFICATION_PREVIEW_MAX) : '';
  return {
    title: name === undefined || name === '' ? APP_TITLE : name,
    body: preview === '' ? options.newMessageLabel : preview,
    tag: message.conversationId,
  };
}

/** The conversation a route path names (`/c/:id`, also `/c/:id/info`), else `null`. */
export function conversationIdFromPath(pathname: string): string | null {
  const match = /^\/c\/([^/?#]+)/.exec(pathname);
  const raw = match?.[1];
  if (raw === undefined) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * A bounded set of message ids already notified, oldest forgotten first: one message never
 * notifies twice (a frame delivered twice, or the same id reaching two code paths), and a
 * tab left open for a week cannot grow it without limit.
 */
export interface SeenIds {
  has(id: string): boolean;
  /** Returns false when it was already there. */
  add(id: string): boolean;
  readonly size: number;
}

export function createSeenIds(capacity = 200): SeenIds {
  const ids = new Set<string>();
  return {
    has: (id) => ids.has(id),
    add(id) {
      if (ids.has(id)) return false;
      ids.add(id);
      if (ids.size > capacity) {
        const oldest = ids.values().next();
        if (oldest.done !== true) ids.delete(oldest.value);
      }
      return true;
    },
    get size() {
      return ids.size;
    },
  };
}

/** What a notification click (service worker message) asks for: a safe conversation id, else `null`. */
export function openConversationFromMessage(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, conversationId } = data as { type?: unknown; conversationId?: unknown };
  if (type !== 'ott:open-conversation') return null;
  return typeof conversationId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(conversationId)
    ? conversationId
    : null;
}
