import { useEffect, useId, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MessageDto } from '@chat/contract/api/message';
import { MessageAttachment } from '@web/modules/chat/components/MessageAttachment';
import { useInView } from '@web/modules/chat/hooks/useInView';
import { useMediaGallery } from '@web/modules/chat/hooks/useMediaGallery';
import type { GalleryTab } from '@web/modules/chat/hooks/useMediaGallery';
import { browseDate, extractLinks } from '@web/modules/chat/model/browse';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import type { BrowseSectionContext } from './browseContext';
import { GalleryTile } from './GalleryTile';

const TABS: ReadonlyArray<{ readonly id: GalleryTab; readonly label: MessageKey }> = [
  { id: 'media', label: 'browse.tab.media' },
  { id: 'files', label: 'browse.tab.files' },
  { id: 'links', label: 'browse.tab.links' },
];

const EMPTY_KEY: Readonly<Record<GalleryTab, MessageKey>> = {
  media: 'browse.media.empty',
  files: 'browse.files.empty',
  links: 'browse.links.empty',
};

export interface BrowseMediaSectionProps {
  readonly ctx: BrowseSectionContext;
}

/**
 * The info drawer's **Photos/Videos · Files** section (D-123, release #11 C4).
 *
 * Only what the server returns is drawn: that conversation's media, under the
 * viewer's `joinedAtSeq` floor, retracted items already gone (FR-4.3, FR-5.6).
 * Pages backwards by `nextBeforeSeq` as the drawer scrolls to the end of it.
 *
 * The tab strip is sticky inside the drawer's own scroll pane.
 */
export function BrowseMediaSection({ ctx }: BrowseMediaSectionProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<GalleryTab>('media');
  const baseId = useId();
  const gallery = useMediaGallery(ctx.conversation.id, tab);

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const at = TABS.findIndex((item) => item.id === tab);
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = TABS[(at + step + TABS.length) % TABS.length]?.id ?? tab;
    setTab(next);
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  };

  return (
    <section aria-label={t('browse.tabs')} className="flex flex-col">
      <div
        role="tablist"
        aria-label={t('browse.tabs')}
        onKeyDown={onTabKeyDown}
        className="sticky top-0 z-10 flex border-b border-hairline bg-panel-bg"
      >
        {TABS.map((item) => {
          const selected = item.id === tab;
          return (
            <button
              key={item.id}
              id={`${baseId}-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(item.id)}
              className={`tap-target flex-1 border-b-2 px-3 text-sm font-medium transition-colors ${
                selected
                  ? 'border-accent text-accent-fg'
                  : 'border-transparent text-text-secondary hover:text-text-primary'
              }`}
            >
              {t(item.label)}
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${tab}`}
        aria-busy={gallery.loading}
        className="px-pane-x py-3"
      >
        {gallery.items.length > 0 &&
          (tab === 'media' ? (
            <ul className="grid grid-cols-3 gap-1">
              {gallery.items.map((message) => (
                <li key={message.id}>
                  <GalleryTile message={message} />
                </li>
              ))}
            </ul>
          ) : tab === 'files' ? (
            <ul className="flex flex-col gap-2">
              {gallery.items.map((message) => (
                <li key={message.id}>
                  <FileRow message={message} />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="flex flex-col gap-2">
              {gallery.items.map((message) => (
                <li key={message.id}>
                  <LinkRow message={message} />
                </li>
              ))}
            </ul>
          ))}

        {gallery.done && gallery.items.length === 0 && (
          <p className="py-6 text-center text-sm text-text-secondary">{t(EMPTY_KEY[tab])}</p>
        )}

        {gallery.failed && (
          <div role="alert" className="flex flex-col items-center gap-2 py-4 text-center">
            <p className="text-sm text-text-secondary">{t('browse.media.failed')}</p>
            <button
              type="button"
              onClick={gallery.loadMore}
              className="text-sm font-semibold text-accent-fg hover:underline"
            >
              {t('browse.retry')}
            </button>
          </div>
        )}

        {!gallery.done && !gallery.failed && (
          <LoadMoreSentinel loading={gallery.loading} onVisible={gallery.loadMore} />
        )}
      </div>
    </section>
  );
}

/**
 * One message that holds links (FR-5.15): each URL as an anchor that opens in a
 * new tab (`noopener noreferrer`), the date it was shared beneath. Text is the
 * message body only, drawn as text — never as HTML.
 */
function LinkRow({ message }: { readonly message: MessageDto }) {
  const urls = extractLinks(message.body);
  return (
    <div className="flex flex-col rounded-bubble bg-bubble-other-bg px-3 py-2">
      {urls.map((url) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-sm text-accent-fg hover:underline"
        >
          {url}
        </a>
      ))}
      <span className="pt-1 text-xs text-text-muted">{browseDate(message.createdAt)}</span>
    </div>
  );
}

/**
 * One file: the thread's own document attachment (original filename, size,
 * download under that filename — FR-5.4), mounted only once the row scrolls
 * near so a long list signs URLs as it is read, plus the date it was shared.
 */
function FileRow({ message }: { readonly message: MessageDto }) {
  const [ref, inView] = useInView<HTMLDivElement>({ once: true });
  return (
    <div ref={ref} className="flex flex-col">
      {inView ? (
        <MessageAttachment message={{ ...message, status: 'sent' }} isMine={false} />
      ) : (
        <div className="mb-1 h-14 rounded-bubble bg-bubble-other-bg" />
      )}
      <span className="px-1 text-xs text-text-muted">{browseDate(message.createdAt)}</span>
    </div>
  );
}

/**
 * The end of a paged list: asks for the next page when it scrolls into view,
 * and is also a button, so a keyboard or a screen reader can ask without
 * scrolling.
 */
export function LoadMoreSentinel({
  loading,
  onVisible,
  label = 'browse.loadMore',
}: {
  readonly loading: boolean;
  readonly onVisible: () => void;
  readonly label?: MessageKey;
}) {
  const { t } = useI18n();
  const [ref, inView] = useInView<HTMLButtonElement>({ rootMargin: '120px' });
  useEffect(() => {
    if (inView && !loading) onVisible();
  }, [inView, loading, onVisible]);

  return (
    <button
      ref={ref}
      type="button"
      disabled={loading}
      onClick={onVisible}
      className="mx-auto mt-3 flex rounded-pill bg-surface-hover px-3 py-1.5 text-xs text-text-secondary hover:bg-surface-selected disabled:opacity-60"
    >
      {loading ? t('browse.loading') : t(label)}
    </button>
  );
}
