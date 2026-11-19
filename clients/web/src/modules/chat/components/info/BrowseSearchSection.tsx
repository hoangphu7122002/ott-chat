import { useId, useState } from 'react';
import type { MessageDto } from '@chat/contract/api/message';
import { useConversationSearch } from '@web/modules/chat/hooks/useConversationSearch';
import { SEARCH_QUERY_MAX, browseDateTime, highlightSegments } from '@web/modules/chat/model/browse';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { useJumpStore } from '@web/stores/jumpStore';
import { INTL_LOCALE, useI18n } from '@web/shared/i18n';
import type { BrowseSectionContext } from './browseContext';
import { LoadMoreSentinel } from './BrowseMediaSection';

export interface BrowseSearchSectionProps {
  readonly ctx: BrowseSectionContext;
}

/**
 * The info drawer's **search in conversation** section (D-123, release #11 C4).
 *
 * Accent-insensitive on the server ("tran" finds "Trần"); the match is
 * highlighted here with the same fold (`highlightSegments`). Selecting a
 * result closes the drawer and asks the thread to jump to that `seq`
 * (`jumpStore` → `useJumpToMessage`), which loads older history into the one
 * message list if it has to.
 */
export function BrowseSearchSection({ ctx }: BrowseSearchSectionProps) {
  const { t, locale } = useI18n();
  const inputId = useId();
  const [raw, setRaw] = useState('');
  const search = useConversationSearch(ctx.conversation.id, raw);
  const requestJump = useJumpStore((state) => state.request);

  const open = (message: MessageDto) => {
    requestJump(message.conversationId, message.seq);
    ctx.close();
  };

  const showNoResults = search.query !== null && search.fetched && search.done && search.items.length === 0;

  return (
    <section aria-labelledby={`${inputId}-title`} className="flex flex-col gap-2 px-pane-x py-3">
      <h3 id={`${inputId}-title`} className="text-sm font-semibold text-text-primary">
        {t('browse.search.title')}
      </h3>

      <div role="search" className="relative">
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 fill-none stroke-current stroke-2 text-text-muted"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path strokeLinecap="round" d="m16 16 4 4" />
        </svg>
        <input
          id={inputId}
          type="search"
          value={raw}
          maxLength={SEARCH_QUERY_MAX}
          onChange={(event) => setRaw(event.target.value)}
          aria-label={t('browse.search.label')}
          aria-describedby={`${inputId}-hint`}
          placeholder={t('browse.search.placeholder')}
          autoComplete="off"
          className="h-tap w-full pointer-fine:h-10 rounded-field bg-surface-hover pr-10 pl-9 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-offset-0 [&::-webkit-search-cancel-button]:hidden"
        />
        {raw !== '' && (
          <button
            type="button"
            onClick={() => setRaw('')}
            aria-label={t('browse.search.clear')}
            className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-pill text-text-muted hover:bg-surface-selected"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-none stroke-current stroke-2">
              <path strokeLinecap="round" d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>
      <p id={`${inputId}-hint`} className="text-xs text-text-muted">
        {t('browse.search.hint')}
      </p>

      <div aria-live="polite" aria-busy={search.loading || search.pending} className="flex flex-col">
        {search.query !== null && search.loading && search.items.length === 0 && (
          <p className="py-3 text-center text-sm text-text-secondary">{t('browse.search.searching')}</p>
        )}
        {showNoResults && (
          <p className="py-3 text-center text-sm text-text-secondary">
            {t('browse.search.noResults', { query: search.query ?? '' })}
          </p>
        )}
        {search.failed && (
          <div role="alert" className="flex flex-col items-center gap-2 py-3 text-center">
            <p className="text-sm text-text-secondary">{t('browse.search.failed')}</p>
            <button
              type="button"
              onClick={search.retry}
              className="text-sm font-semibold text-accent-fg hover:underline"
            >
              {t('browse.retry')}
            </button>
          </div>
        )}
      </div>

      {search.query !== null && search.items.length > 0 && (
        <ul className="-mx-2 flex flex-col">
          {search.items.map((message) => {
            const name = personName(
              ctx.namesByUserId.get(message.senderId) ?? message.senderDisplayName,
              t(UNKNOWN_PERSON_KEY),
            );
            const date = browseDateTime(message.createdAt, INTL_LOCALE[locale]);
            return (
              <li key={message.id}>
                <button
                  type="button"
                  onClick={() => open(message)}
                  aria-label={t('browse.search.result', { name, date })}
                  className="flex w-full flex-col gap-0.5 rounded-panel px-2 py-2 text-left hover:bg-surface-hover"
                >
                  <span className="flex w-full items-baseline gap-2">
                    <span className="ellipsis flex-1 text-sm font-semibold text-text-primary">{name}</span>
                    <span className="shrink-0 text-xs text-text-muted">{date}</span>
                  </span>
                  {/* The body is content, not a label: drawn as-is, with the match marked. */}
                  <span className="line-clamp-2 text-sm leading-vn text-text-secondary">
                    {highlightSegments(message.body, search.query ?? '').map((segment, index) =>
                      segment.match ? (
                        <mark
                          key={index}
                          className="rounded-[3px] bg-accent-soft font-semibold text-accent-fg"
                        >
                          {segment.text}
                        </mark>
                      ) : (
                        <span key={index}>{segment.text}</span>
                      ),
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {search.query !== null && search.items.length > 0 && !search.done && !search.failed && (
        <LoadMoreSentinel
          loading={search.loading}
          onVisible={search.loadMore}
          label="browse.search.loadMore"
        />
      )}
    </section>
  );
}
