import { useEffect, useState } from 'react';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useChatService } from '@web/modules/chat/hooks/useChatService';

export interface MessageAttachmentProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * What a media message shows above its text — **release #6 owns this file**.
 *
 * `message.media` is already on `MessageDto` (the T0 seam) and so already
 * flows through `SentMessage`; nothing about the model needed changing to
 * read it here. A `sending` message has no `media` — it is not a `MessageDto`
 * yet — so this still narrows on `status` first, same as the placeholder did.
 *
 * **A retracted message renders no attachment either**, even though the DTO
 * does not say whether the server clears `media` on retraction (only that
 * `body` becomes `''`) — ticket #45 flagged this as worth a decision rather
 * than a guess. Treating `retractedAt` as "hide the media too" is the
 * conservative reading: FR-5.6/FR-7.2's whole point is that a retracted
 * message stops being shown, and rendering an attachment a moderator or the
 * sender asked to withdraw because the DTO happened to still carry the key
 * would defeat that regardless of which side of the ambiguity is "correct".
 *
 * Exchanges the stored `key` for a viewing URL **when this renders**, not
 * when the message arrived — a signed URL lives 1–2 hours and a message row
 * is read for months, which is why `MediaDto` carries a key and not a URL
 * (D-50, NFR-8). Re-asks whenever the message identity changes, not on every
 * unrelated re-render.
 */
export function MessageAttachment({ message }: MessageAttachmentProps) {
  const chatService = useChatService();
  const [viewUrl, setViewUrl] = useState<string | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const media = message.status === 'sent' && message.retractedAt === undefined ? message.media : undefined;
  const conversationId = message.conversationId;
  const mediaKey = media?.key;
  const posterKey = media?.posterKey;

  useEffect(() => {
    setViewUrl(null);
    setPosterUrl(null);
    setImageFailed(false);
    if (!mediaKey) return;

    let cancelled = false;

    void chatService.getMediaViewUrl(conversationId, mediaKey).then((result) => {
      if (!cancelled && result.ok) setViewUrl(result.value.url);
    });

    if (posterKey) {
      void chatService.getMediaViewUrl(conversationId, posterKey).then((result) => {
        if (!cancelled && result.ok) setPosterUrl(result.value.url);
      });
    }

    return () => {
      cancelled = true;
    };
    // Depends on the two keys, not `media` (a fresh object every merge — e.g.
    // release #7's reaction taps rewrite the same message) — re-asking on
    // every unrelated field change would hammer getMediaViewUrl for nothing.
  }, [chatService, conversationId, mediaKey, posterKey]);

  if (message.status !== 'sent' || !media) return null;

  if (message.kind === 'image') {
    return (
      <div className="mb-1">
        {viewUrl && !imageFailed ? (
          <img
            src={viewUrl}
            alt={media.filename ?? 'attachment'}
            onError={() => setImageFailed(true)}
            className="max-h-64 max-w-full rounded-md object-contain"
          />
        ) : (
          <div className="flex h-32 w-48 items-center justify-center rounded-md bg-slate-200 text-xs text-slate-500">
            {imageFailed ? 'Image unavailable' : 'Loading image…'}
          </div>
        )}
      </div>
    );
  }

  if (message.kind === 'video') {
    return (
      <div className="mb-1">
        {/* `controls`, no `autoplay` — "playing on demand" (ticket #45 §4). The
            poster shows before anyone presses play; `viewUrl` is the video
            itself, resolved the same way as the poster, above. */}
        <video
          controls
          poster={posterUrl ?? undefined}
          src={viewUrl ?? undefined}
          className="max-h-64 max-w-full rounded-md bg-black"
        >
          <track kind="captions" />
        </video>
      </div>
    );
  }

  if (message.kind === 'document') {
    return (
      <div className="mb-1">
        {viewUrl ? (
          // `download` asks the browser to save under the original filename
          // (FR-5.4) rather than whatever the last path segment of a signed
          // URL happens to be.
          <a
            href={viewUrl}
            download={media.filename}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm underline"
          >
            📄 {media.filename ?? 'Download attachment'}
          </a>
        ) : (
          <span className="text-xs text-slate-500">Loading attachment…</span>
        )}
      </div>
    );
  }

  return null;
}
