/**
 * D-189 — what a phone notification says. Pure: the use case supplies the facts, the sender
 * (`adapters/outbound/push/`) turns the result into the FCM request.
 *
 * `PushPayload` is a union so a call ring (phase C, FR-14) is a new member and a new `case` in
 * the sender, never a rewrite. **`call` is declared and deliberately not built**: nothing
 * produces one, and the sender refuses it.
 *
 * D-193 — five kinds of notification now share one shape (`NotificationPush`): a `message`, a
 * `mention`, a `reaction`, a `friend_request` and a `group_added`. Each names the Android channel it
 * belongs to (so the person can silence one kind in the OS settings) and a **tag** that makes a
 * repeat replace the notification on screen instead of stacking.
 */

/** The body is cut here (code points, not UTF-16 units), then an ellipsis. */
export const PUSH_BODY_MAX_CHARS = 100;

/** The body when the person's preview is off, or the message has nothing to say. */
export const HIDDEN_BODY = 'New message';

/** The title when chat has no display name for the sender. */
export const FALLBACK_TITLE = 'ott chat';

/** What a notification is about. The service worker and the app route a tap by `data.type`. */
export type PushKind = 'message' | 'mention' | 'reaction' | 'friend_request' | 'group_added';

/**
 * The Android notification channels (D-193, FR-8.7). The app creates all five at launch
 * (`MainActivity`); the server names one in every FCM message, and a push to a channel that does not
 * exist is dropped by Android 8+. Changing a channel's **importance** after creation is not possible
 * (the user owns it), so the choice is made once, in `docs/ops/android-push-firebase.md`.
 * `calls` is created for phase C (FR-14) and nothing is sent to it yet.
 */
export const ANDROID_CHANNELS = ['messages', 'mentions', 'social', 'calls', 'reactions'] as const;
export type AndroidChannel = (typeof ANDROID_CHANNELS)[number];

export interface NotificationPush {
  readonly type: PushKind;
  readonly channel: AndroidChannel;
  readonly title: string;
  readonly body: string;
  /**
   * Collapses repeats into one notification on the device (FCM `android.notification.tag`, the
   * notification `tag` the service worker sets) and, hashed to 32 characters, into one undelivered
   * push at the push service (Web Push `Topic`). A message's tag is its conversation, so the
   * foreground layer (D-190) and the push share it.
   */
  readonly tag: string;
  /** What a tap needs, all strings (FCM `data` values are). `type` is always `kind`. */
  readonly data: { readonly type: PushKind } & Readonly<Record<string, string>>;
}

/** Phase C (FR-14): an incoming call. Declared so the sender has a seam; not produced anywhere yet. */
export interface CallPush {
  readonly type: 'call';
  readonly callId: string;
  readonly conversationId: string;
  readonly callerName: string;
}

export type PushPayload = NotificationPush | CallPush;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const truncateBody = (text: string, max = PUSH_BODY_MAX_CHARS): string => {
  const chars = Array.from(oneLine(text));
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max).join('').trimEnd()}…`;
};

export interface MessagePushFacts {
  readonly senderName: string | null | undefined;
  /** The event's preview: the text, or a label ("Photo", "Voice message", "Poll: …") for anything that is not text. */
  readonly preview: string;
  readonly conversationId: string;
  readonly messageId: string;
  /**
   * Whether the body may carry the message: the person's `hideContent` preference, inverted (D-193).
   * Off, the body is the neutral `New message`.
   */
  readonly showPreview: boolean;
  /** `mention` (FR-5.13): the message names this person. Absent: an ordinary `message`. */
  readonly kind?: 'message' | 'mention';
}

const clean = (name: string | null | undefined): string =>
  name === null || name === undefined ? '' : oneLine(name);

export const buildMessagePush = (facts: MessagePushFacts): NotificationPush => {
  const kind = facts.kind ?? 'message';
  const name = clean(facts.senderName);
  const preview = facts.showPreview ? truncateBody(facts.preview) : '';
  const body = preview === '' ? HIDDEN_BODY : preview;
  const data = { type: kind, conversationId: facts.conversationId, messageId: facts.messageId } as const;
  if (kind === 'mention') {
    return {
      type: 'mention',
      channel: 'mentions',
      title: name === '' ? 'Someone mentioned you' : `${name} mentioned you`,
      body,
      // Its own tag: a later plain message in the thread must not replace "you were mentioned".
      tag: `mention:${facts.conversationId}`,
      data: { ...data, type: 'mention' },
    };
  }
  return {
    type: 'message',
    channel: 'messages',
    title: name === '' ? FALLBACK_TITLE : name,
    body,
    tag: facts.conversationId,
    data: { ...data, type: 'message' },
  };
};

/** The six codes chat stores (GLOSSARY "Reaction"), as characters. An unknown code is worded without a character. */
const REACTION_CHARACTERS: Readonly<Record<string, string>> = {
  heart: '❤️',
  like: '👍',
  haha: '😂',
  wow: '😮',
  sad: '😢',
  angry: '😡',
};

export interface ReactionPushFacts {
  readonly reactorName: string | null | undefined;
  readonly reaction: string;
  readonly conversationId: string;
  readonly messageId: string;
}

/**
 * FR-8.2, FR-8.7 — "<name> reacted ❤️ to your message". Never carries the message's text, so
 * `hideContent` does not change it. One notification per message: a second reaction replaces it.
 */
export const buildReactionPush = (facts: ReactionPushFacts): NotificationPush => {
  const name = clean(facts.reactorName);
  const character = REACTION_CHARACTERS[facts.reaction];
  return {
    type: 'reaction',
    channel: 'reactions',
    title: name === '' ? FALLBACK_TITLE : name,
    body: character === undefined ? 'Reacted to your message' : `Reacted ${character} to your message`,
    tag: `reaction:${facts.messageId}`,
    data: {
      type: 'reaction',
      conversationId: facts.conversationId,
      messageId: facts.messageId,
    },
  };
};

export interface FriendRequestPushFacts {
  readonly fromName: string | null | undefined;
  readonly requestId: string;
  readonly fromUserId: string;
}

/** FR-8.7 — "<name> sent you a friend request". A tap opens the friends screen. */
export const buildFriendRequestPush = (facts: FriendRequestPushFacts): NotificationPush => {
  const name = clean(facts.fromName);
  return {
    type: 'friend_request',
    channel: 'social',
    title: 'New friend request',
    body: name === '' ? 'Someone sent you a friend request' : `${name} sent you a friend request`,
    tag: `friend-request:${facts.requestId}`,
    data: { type: 'friend_request', requestId: facts.requestId, userId: facts.fromUserId },
  };
};

export interface GroupAddedPushFacts {
  readonly actorName: string | null | undefined;
  readonly groupName: string | null | undefined;
  readonly conversationId: string;
}

/** FR-8.7 — "<name> added you to <group>". A tap opens the group. */
export const buildGroupAddedPush = (facts: GroupAddedPushFacts): NotificationPush => {
  const name = clean(facts.actorName);
  const group = clean(facts.groupName);
  const who = name === '' ? 'Someone' : name;
  return {
    type: 'group_added',
    channel: 'social',
    title: group === '' ? 'Added to a group' : group,
    body: `${who} added you to ${group === '' ? 'a group' : 'the group'}`,
    tag: `group:${facts.conversationId}`,
    data: { type: 'group_added', conversationId: facts.conversationId },
  };
};
