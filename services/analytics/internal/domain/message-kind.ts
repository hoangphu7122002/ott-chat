/**
 * Chat's `MessageSentEvent.kind` (`@chat/contract/events/message-sent.js`),
 * repeated here rather than imported: the analytics domain must not depend on
 * another service's contract (rule 1 — standard library and `@ott/kernel`
 * only). The application layer is what bridges the two types.
 */
export type MessageKind = 'text' | 'image' | 'video' | 'document' | 'audio' | 'poll';

/** The `analytics.daily_user_activity` column a message's kind increments (FR-6.3). */
export type ContentCountColumn =
  'textCount' | 'imageCount' | 'videoCount' | 'documentCount' | 'audioCount' | 'pollCount';

/**
 * Which per-kind counter a message bumps. A `switch` with no `default`, so a
 * fifth `MessageKind` fails to compile here first, rather than silently
 * miscounting in production.
 */
export const contentCountColumnFor = (kind: MessageKind): ContentCountColumn => {
  switch (kind) {
    case 'text':
      return 'textCount';
    case 'image':
      return 'imageCount';
    case 'video':
      return 'videoCount';
    case 'document':
      return 'documentCount';
    case 'audio':
      return 'audioCount';
    case 'poll':
      return 'pollCount';
  }
};
