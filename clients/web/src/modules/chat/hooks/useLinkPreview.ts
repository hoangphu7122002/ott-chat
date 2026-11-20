import { useEffect, useState } from 'react';
import type { LinkPreviewDto } from '@chat/contract/api/link-preview';
import { createLinkPreviewCache } from '@web/modules/chat/model/link-preview-cache';
import { useChatService } from './useChatService';

/** One cache for the tab: a URL is asked about once per session, however many bubbles show it (D-178). */
const cache = createLinkPreviewCache();

/**
 * The preview card for `url`, or `null` while loading, when there is none, and
 * when `url` is `null` (nothing to look up, or the message is not sent yet).
 */
export function useLinkPreview(url: string | null): LinkPreviewDto | null {
  const chatService = useChatService();
  const [loaded, setLoaded] = useState<{
    readonly url: string;
    readonly preview: LinkPreviewDto | null;
  } | null>(null);

  useEffect(() => {
    if (url === null) return;
    let cancelled = false;
    void cache
      .load(url, async (target) => {
        const result = await chatService.getLinkPreview(target);
        return result.ok ? result.value.preview : null;
      })
      .then((preview) => {
        if (!cancelled) setLoaded({ url, preview });
      });
    return () => {
      cancelled = true;
    };
  }, [chatService, url]);

  if (url === null) return null;
  const known = cache.peek(url);
  if (known !== undefined) return known;
  return loaded?.url === url ? loaded.preview : null;
}
