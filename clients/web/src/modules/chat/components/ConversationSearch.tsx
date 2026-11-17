import { useI18n } from '@web/shared/i18n';

export interface ConversationSearchProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/**
 * The conversation list's search field (T20).
 *
 * It sits **below** the pane header rather than inside it, which is where both
 * reference apps put it and is also what keeps T1's contract true: the header
 * stays exactly `h-header` with its hairline on the same `y` as the thread
 * pane's at ≥768px, and this row is chrome underneath that line.
 *
 * It is also outside the `<nav aria-label="Conversations">` that holds the
 * rows, because `conversationRows()` in `tests/e2e/support/fixtures.ts` scopes
 * "a conversation" to that landmark — a control above the list must never be
 * able to answer as a row.
 *
 * The accessible name is *Search conversations*. Not "Search" alone: the
 * contacts screen has a `Search by name or email` field and the list pane is on
 * screen beside it, so a bare "Search" would be two fields with one name. It
 * contains neither "Password" nor "sign in" — `getByLabel` matches on a
 * substring and T12 has traps on both.
 *
 * Controlled, with no debounce: the filter is a synchronous pass over an array
 * the client already holds (see `model/search.ts`), so there is nothing to wait
 * for and a debounce would only add lag between the key and the list.
 */
export function ConversationSearch({ value, onChange }: ConversationSearchProps) {
  const { t } = useI18n();

  return (
    <div className="shrink-0 px-pane-x pt-2 pb-1.5">
      <div className="relative flex items-center">
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="none"
          className="pointer-events-none absolute left-3 h-4 w-4 text-text-muted"
        >
          <circle cx="9" cy="9" r="5.25" stroke="currentColor" strokeWidth="1.6" />
          <path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>

        <input
          type="search"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          // Escape clears without reaching for the mouse — and stops the browser's
          // own type=search clear, which fires no React change event on every engine.
          onKeyDown={(event) => {
            if (event.key === 'Escape' && value !== '') {
              event.preventDefault();
              onChange('');
            }
          }}
          aria-label={t('list.search')}
          placeholder={t('list.search')}
          // 44px for a finger is the T0 touch floor — a tablet is wider than the pane breakpoint and
          // still touch, so the field shrinks to 36px only under a fine (mouse) pointer, where
          // a 44px field looks like a form.
          // `pr-11` reserves the room the clear button occupies.
          className={[
            'h-tap w-full rounded-field bg-surface-hover pr-11 pl-9 text-[15px] text-text-primary pointer-fine:h-9',
            // No `outline-none` anywhere here: the focus ring comes from the
            // one `:focus-visible` rule in `styles/index.css`, and a utility
            // would out-specify it and take the ring off a keyboard user.
            'placeholder:text-text-muted focus:bg-panel-bg',
            'border border-transparent focus:border-hairline',
            // Safari draws its own clear affordance on type=search; ours is the
            // one that tells React, so the native one must not double it.
            '[&::-webkit-search-cancel-button]:hidden',
          ].join(' ')}
        />

        {value !== '' && (
          <button
            type="button"
            onClick={() => {
              onChange('');
            }}
            aria-label={t('list.clearSearch')}
            // Absolutely placed so the 44px hit area can overhang the 36px field
            // at desktop without making the field itself taller.
            className="tap-target absolute right-0 flex items-center justify-center rounded-full text-text-secondary hover:text-text-primary"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none">
              <path d="m5.5 5.5 9 9m0-9-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
