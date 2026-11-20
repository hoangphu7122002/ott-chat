import { useEffect, useState } from 'react';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useI18n } from '@web/shared/i18n';
import { VoiceMessage } from './VoiceMessage';

export interface MessageAttachmentProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/** `1.4 MB`, the way a file row reads it — never `1468006 bytes`. */
/**
 * `B` / `KB` / `MB` are SI-ish unit symbols, not words: they are the same in
 * both catalogues and in every file manager on either side. Only the *number*
 * is locale-shaped, so only the number goes through `Intl`.
 */
function formatSize(bytes: number, formatNumber: (value: number) => string): string {
  if (bytes < 1024) return `${formatNumber(bytes)} B`;
  if (bytes < 1024 * 1024) return `${formatNumber(Math.round(bytes / 1024))} KB`;
  return `${formatNumber(Number((bytes / (1024 * 1024)).toFixed(1)))} MB`;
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
 *
 * **UI note (T5).** All three kinds are clipped to `--radius-bubble` so the
 * attachment shares the bubble's corners, and all three are sized by a
 * `max-width`/`max-height` box rather than by the file: one of the seeded
 * images is a 1×1 test PNG, so intrinsic size is not something to trust. The
 * image and video boxes therefore also carry a `min-height`, or that 1×1 would
 * collapse the bubble to a hairline.
 */
function MediaAttachment({ message, isMine }: MessageAttachmentProps) {
  const { t, formatNumber } = useI18n();
  const chatService = useChatService();
  const [viewUrl, setViewUrl] = useState<string | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [videoStarted, setVideoStarted] = useState(false);

  const media = message.status === 'sent' && message.retractedAt === undefined ? message.media : undefined;
  const conversationId = message.conversationId;
  const mediaKey = media?.key;
  const posterKey = media?.posterKey;

  useEffect(() => {
    setViewUrl(null);
    setPosterUrl(null);
    setImageFailed(false);
    setVideoStarted(false);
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

  // Every kind is clipped to the bubble's own radius, so an attachment reads as
  // part of the bubble rather than a card dropped into it.
  const frame = 'mb-1 max-w-full overflow-hidden rounded-bubble';
  // What stands in for a picture before its signed URL resolves: a fixed plate,
  // so the thread does not jump by a full bubble height when it does.
  const placeholder = `${frame} flex h-40 w-60 max-w-full items-center justify-center bg-bubble-other-bg`;

  if (message.kind === 'image') {
    if (imageFailed) {
      // A signed URL simply expires, so this is an ordinary state, not a bug.
      // It degrades to a readable row — never the browser's broken-image glyph.
      return (
        <div className={`${frame} flex items-center gap-2 bg-bubble-other-bg px-3 py-2`}>
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-5 shrink-0 fill-none stroke-current stroke-[1.75] text-text-muted"
          >
            <path strokeLinejoin="round" d="M3.5 5.5h17v13h-17z" />
            <path strokeLinejoin="round" d="m5 16 4.5-5 3.5 4 2.5-2.5 3.5 3.5" />
          </svg>
          <span className="flex min-w-0 flex-col">
            <span className="ellipsis text-sm text-text-primary">
              {media.filename ?? t('attachment.image')}
            </span>
            <span className="text-xs text-text-muted">{t('attachment.imageUnavailable')}</span>
          </span>
        </div>
      );
    }

    if (!viewUrl) {
      return (
        <div className={placeholder}>
          <span className="text-xs text-text-muted">{t('attachment.loadingImage')}</span>
        </div>
      );
    }

    return (
      <a
        href={viewUrl}
        target="_blank"
        rel="noreferrer"
        // Clicking opens the full-size original. A dedicated in-app lightbox
        // would be a new overlay component, which is not in this file scope.
        //
        // `min-h`/`min-w` on the frame, `max-h` on the image, and **no width on
        // either**: `MediaDto` carries no intrinsic dimensions, so the image
        // has to size itself. A 1200×800 photo is bounded by max-h-64 and the
        // bubble's own max-width; the seeded 1×1 test PNG draws at 1px on a
        // 96px plate instead of being upscaled into a full-bubble smear.
        className={`${frame} flex min-h-24 min-w-24 items-center justify-center bg-bubble-other-bg`}
      >
        <img
          src={viewUrl}
          alt={media.filename ?? t('attachment.alt')}
          onError={() => setImageFailed(true)}
          className="max-h-64 max-w-full object-contain"
        />
      </a>
    );
  }

  if (message.kind === 'video') {
    return (
      // `aspect-video` rather than a measured height: the poster is generated
      // client-side and its size is not in the DTO either, so a fixed 16:9
      // plate is what keeps the thread from jumping when it loads.
      <div className={`relative ${frame} aspect-video w-72 bg-black`}>
        {/* `controls`, no `autoplay` — "playing on demand" (ticket #45 §4). The
            poster shows before anyone presses play; `viewUrl` is the video
            itself, resolved the same way as the poster, above. */}
        <video
          controls
          poster={posterUrl ?? undefined}
          src={viewUrl ?? undefined}
          onPlay={() => setVideoStarted(true)}
          className="size-full object-contain"
        >
          <track kind="captions" />
        </video>

        {/* A play affordance over the poster. `pointer-events-none` so the tap
            still reaches the video's own controls underneath, and it goes away
            the moment playback starts — after that the native controls say
            everything it was saying. */}
        {!videoStarted && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="flex size-12 items-center justify-center rounded-pill bg-black/45 shadow-popover">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 translate-x-px fill-white">
                <path d="M8 5.5v13a.6.6 0 0 0 .92.5l10-6.5a.6.6 0 0 0 0-1l-10-6.5a.6.6 0 0 0-.92.5Z" />
              </svg>
            </span>
          </span>
        )}
      </div>
    );
  }

  if (message.kind === 'document') {
    const label = media.filename ?? t('attachment.file');

    if (!viewUrl) {
      return (
        <div className={`${frame} flex items-center gap-3 bg-bubble-other-bg px-3 py-2`}>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-panel bg-hairline" />
          <span className="text-xs text-text-muted">{t('attachment.loading')}</span>
        </div>
      );
    }

    return (
      // `download` asks the browser to save under the original filename
      // (FR-5.4) rather than whatever the last path segment of a signed
      // URL happens to be. It only has that effect because media is served
      // same-origin — do not move this to a cross-origin host.
      <a
        href={viewUrl}
        download={media.filename}
        target="_blank"
        rel="noreferrer"
        className={`${frame} flex items-center gap-3 px-3 py-2 transition-colors ${
          isMine
            ? 'bg-accent-strong/40 hover:bg-accent-strong/60'
            : 'bg-bubble-other-bg hover:bg-surface-hover'
        }`}
      >
        <span
          className={`flex size-10 shrink-0 items-center justify-center rounded-panel ${
            isMine ? 'bg-accent-contrast/20 text-accent-contrast' : 'bg-panel-bg text-text-secondary'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-5 fill-none stroke-current stroke-[1.75]"
          >
            <path strokeLinejoin="round" d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5Z" />
            <path strokeLinejoin="round" d="M13.5 3v5.5H19" />
          </svg>
        </span>

        <span className="flex min-w-0 flex-col">
          <span
            className={`ellipsis text-sm font-medium ${isMine ? 'text-bubble-self-text' : 'text-text-primary'}`}
          >
            {label}
          </span>
          <span className={`text-xs ${isMine ? 'text-bubble-self-meta' : 'text-text-secondary'}`}>
            {formatSize(media.sizeBytes, formatNumber)}
          </span>
        </span>
      </a>
    );
  }

  return null;
}

/** Every `kind` this build knows how to draw (a poll has its own bubble, FR-5.17); anything else is a newer client's message. */
const KNOWN_KINDS: ReadonlySet<string> = new Set([
  'text',
  'image',
  'video',
  'document',
  'audio',
  'system',
  'poll',
]);

/**
 * The attachment above a bubble's text. Photos, videos and files are
 * `MediaAttachment`, above. A voice message (FR-5.14, D-166) is `VoiceMessage`:
 * a retracted one draws nothing here (the bubble says "retracted" and the audio
 * must not stay playable), and one still sending draws its waveform, disabled.
 *
 * A `kind` this build has never heard of — a message from a newer client — shows
 * one neutral line instead of an empty bubble, and never throws.
 */
export function MessageAttachment({ message, isMine }: MessageAttachmentProps) {
  const { t } = useI18n();
  if (message.kind === 'audio') {
    if (message.status === 'sent' && message.retractedAt !== undefined) return null;
    return <VoiceMessage message={message} />;
  }
  if (!KNOWN_KINDS.has(message.kind)) {
    if (message.status === 'sent' && message.retractedAt !== undefined) return null;
    return <p className="mb-1 text-sm italic opacity-80">{t('attachment.unsupportedKind')}</p>;
  }
  return <MediaAttachment message={message} isMine={isMine} />;
}
