import type { EventEnvelope } from './envelope.js';

/**
 * Published after a message is committed (release #5, T0). Carries enough
 * that neither consumer planned for this release has to read chat's
 * database back — reaching into another service's tables is what rule 4
 * exists to refuse, so the event has to be self-sufficient instead:
 *
 * - the notification consumer (T2, FR-8.1) needs who sent it, which
 *   conversation, and a preview
 * - the analytics consumer (T3, FR-6.3) needs the content kind; `occurredAt`
 *   on the envelope is the timestamp it rolls up by
 *
 * `preview` is a rendering decision made once, by the publisher that still
 * has the full message body — never re-derived by a consumer, and never the
 * body itself (a document or video has none worth sending).
 */
export interface MessageSentEvent extends EventEnvelope {
  readonly type: 'MessageSent';
  readonly messageId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly kind: 'text' | 'image' | 'video' | 'document';
  readonly preview: string;
}
