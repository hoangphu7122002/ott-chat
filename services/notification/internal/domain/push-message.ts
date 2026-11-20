/**
 * D-189 — what a phone notification says. Pure: the use case supplies the facts, the sender
 * (`adapters/outbound/push/`) turns the result into the FCM request.
 *
 * `PushPayload` is a union so a call ring (phase C, FR-14) is a new member and a new `case` in
 * the sender, never a rewrite. **`call` is declared and deliberately not built**: nothing
 * produces one, and the sender refuses it.
 */

/** The body is cut here (code points, not UTF-16 units), then an ellipsis. */
export const PUSH_BODY_MAX_CHARS = 100;

/** The body when the person's preview is off, or the message has nothing to say. */
export const HIDDEN_BODY = 'New message';

/** The title when chat has no display name for the sender. */
export const FALLBACK_TITLE = 'ott chat';

export interface MessagePush {
  readonly type: 'message';
  readonly title: string;
  readonly body: string;
  /** Collapses notifications of one conversation into one on the device (FCM `tag`). */
  readonly tag: string;
  readonly data: {
    readonly type: 'message';
    readonly conversationId: string;
    readonly messageId: string;
  };
}

/** Phase C (FR-14): an incoming call. Declared so the sender has a seam; not produced anywhere yet. */
export interface CallPush {
  readonly type: 'call';
  readonly callId: string;
  readonly conversationId: string;
  readonly callerName: string;
}

export type PushPayload = MessagePush | CallPush;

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
   * Whether the body may carry the message. **Always `true` today**: no flag in the system lets a
   * person hide message text from notifications (checked: identity and chat carry only
   * `show_read_receipts` and `show_last_seen`). The seam exists so that flag, when it exists, is one
   * argument here and not a rewrite (D-189).
   */
  readonly showPreview: boolean;
}

export const buildMessagePush = (facts: MessagePushFacts): MessagePush => {
  const name = facts.senderName === null || facts.senderName === undefined ? '' : oneLine(facts.senderName);
  const preview = facts.showPreview ? truncateBody(facts.preview) : '';
  return {
    type: 'message',
    title: name === '' ? FALLBACK_TITLE : name,
    body: preview === '' ? HIDDEN_BODY : preview,
    tag: facts.conversationId,
    data: { type: 'message', conversationId: facts.conversationId, messageId: facts.messageId },
  };
};
