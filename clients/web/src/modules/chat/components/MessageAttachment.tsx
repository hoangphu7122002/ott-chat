import type { ChatMessage } from '@web/modules/chat/model/types';

export interface MessageAttachmentProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * What a media message shows above its text — **release #6 owns this file**.
 *
 * It renders nothing today, and `MessageBubble` already mounts it. That is the
 * point: release #6 and release #7 both change how a message looks, and if both
 * edited `MessageBubble` they would conflict in the one file neither of them is
 * really about. So the bubble was given its two extension points up front, the
 * same way `handlers/` gave the HTTP layer its two — each release fills a file
 * nobody else opens.
 *
 * `message.media` is already on `MessageDto` (the T0 seam) and so already flows
 * through `SentMessage`. Nothing about the model needs changing to read it here.
 *
 * A `sending` message has no `media` — it is not a `MessageDto` yet — which is
 * why this narrows on `status` before looking. An optimistic local preview
 * during upload is a decision for release #6, not something this placeholder
 * should pre-empt.
 */
export function MessageAttachment({ message }: MessageAttachmentProps) {
  if (message.status !== 'sent' || message.media === undefined) return null;
  return null; // release #6
}
