import { useEffect, useState } from 'react';
import type { MessageDto } from '@chat/contract/api/message';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useInView } from '@web/modules/chat/hooks/useInView';
import { browseDate } from '@web/modules/chat/model/browse';
import { useI18n } from '@web/shared/i18n';

export interface GalleryTileProps {
  readonly message: MessageDto;
}

/**
 * One square of the Photos/Videos grid.
 *
 * The same viewing path as `MessageAttachment`: the stored key is exchanged
 * for a CloudFront-signed URL **when the tile renders** (D-50) — and here only
 * once it scrolls near, so a gallery of three hundred photos does not sign
 * three hundred URLs to show twelve. A video shows its client-drawn poster
 * (D-52) under a play mark.
 *
 * Opening is what the thread already does with a picture: the signed original
 * in a new tab, where the browser's own viewer (or `<video>` player) shows it.
 * No second player is built here.
 */
export function GalleryTile({ message }: GalleryTileProps) {
  const { t } = useI18n();
  const chatService = useChatService();
  const [ref, inView] = useInView<HTMLAnchorElement>({ once: true });
  const [viewUrl, setViewUrl] = useState<string | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);

  const isVideo = message.kind === 'video';
  const conversationId = message.conversationId;
  const mediaKey = message.media?.key;
  const posterKey = message.media?.posterKey;

  useEffect(() => {
    if (!inView || mediaKey === undefined) return undefined;
    let cancelled = false;
    void chatService.getMediaViewUrl(conversationId, mediaKey).then((result) => {
      if (cancelled || !result.ok) return;
      setViewUrl(result.value.url);
      if (!isVideo) setThumbUrl(result.value.url);
    });
    if (isVideo && posterKey !== undefined) {
      void chatService.getMediaViewUrl(conversationId, posterKey).then((result) => {
        if (!cancelled && result.ok) setThumbUrl(result.value.url);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [inView, chatService, conversationId, mediaKey, posterKey, isVideo]);

  const label = t(isVideo ? 'browse.media.video' : 'browse.media.photo', {
    date: browseDate(message.createdAt),
  });

  return (
    <a
      ref={ref}
      href={viewUrl ?? undefined}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={message.media?.filename ?? label}
      aria-disabled={viewUrl === null}
      onClick={(event) => {
        if (viewUrl === null) event.preventDefault();
      }}
      className={`relative block aspect-square overflow-hidden rounded-[6px] focus-visible:outline-offset-2 ${
        isVideo ? 'bg-black' : 'bg-bubble-other-bg'
      }`}
    >
      {thumbUrl !== null && !thumbFailed && (
        <img
          src={thumbUrl}
          alt=""
          loading="lazy"
          onError={() => setThumbFailed(true)}
          className="size-full object-cover"
        />
      )}
      {(thumbUrl === null || thumbFailed) && !isVideo && (
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center text-text-muted"
        >
          <svg viewBox="0 0 24 24" className="size-6 fill-none stroke-current stroke-[1.75]">
            <path strokeLinejoin="round" d="M3.5 5.5h17v13h-17z" />
            <path strokeLinejoin="round" d="m5 16 4.5-5 3.5 4 2.5-2.5 3.5 3.5" />
          </svg>
        </span>
      )}
      {isVideo && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <span className="flex size-8 items-center justify-center rounded-pill bg-black/45">
            <svg viewBox="0 0 24 24" className="size-4 translate-x-px fill-white">
              <path d="M8 5.5v13a.6.6 0 0 0 .92.5l10-6.5a.6.6 0 0 0 0-1l-10-6.5a.6.6 0 0 0-.92.5Z" />
            </svg>
          </span>
        </span>
      )}
    </a>
  );
}
