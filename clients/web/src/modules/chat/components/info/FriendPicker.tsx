import { useMemo, useState } from 'react';
import type { ContactDto } from '@web/modules/contacts/types';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { foldForSearch } from '@web/modules/chat/model/search';
import { useI18n } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { AvatarBadge } from './AvatarBadge';

export interface FriendPickerProps {
  /** Friends (GET /contacts, which lists friends under D-120), already minus anyone who cannot be picked. */
  readonly friends: readonly ContactDto[];
  readonly selected: ReadonlySet<string>;
  readonly onToggle: (userId: string) => void;
  readonly disabled?: boolean;
  /** Shown when `friends` is empty. */
  readonly emptyText: string;
}

/**
 * A searchable checklist of friends, used by "New group" and by "Add members".
 * A real checkbox per row, so a screen reader and a keyboard get the checked
 * state for free. The whole row is the label, a 44px tap target.
 */
export function FriendPicker({
  friends,
  selected,
  onToggle,
  disabled = false,
  emptyText,
}: FriendPickerProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const folded = foldForSearch(query.trim());
  const shown = useMemo(
    () =>
      folded === ''
        ? friends
        : friends.filter((friend) => foldForSearch(friend.displayName ?? '').includes(folded)),
    [friends, folded],
  );

  if (friends.length === 0) {
    return <p className="px-1 py-4 text-center text-sm leading-vn text-text-muted">{emptyText}</p>;
  }

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('group.friends.search')}
        aria-label={t('group.friends.search')}
        className="h-tap w-full pointer-fine:h-10 shrink-0 rounded-field bg-surface-hover px-4 text-sm text-text-primary placeholder:text-text-muted focus:bg-panel-bg focus:outline-2 focus:outline-accent"
      />
      {shown.length === 0 ? (
        <p role="status" className="py-4 text-center text-sm text-text-muted">
          {t('group.friends.noMatch', { query: query.trim() })}
        </p>
      ) : (
        <ul className="flex flex-col">
          {shown.map((friend) => {
            const name = personName(friend.displayName, t(UNKNOWN_PERSON_KEY));
            const avatar = personAvatar({
              userId: friend.contactId,
              displayName: friend.displayName,
              avatarUrl: friend.avatarUrl,
            });
            const checked = selected.has(friend.contactId);
            return (
              <li key={friend.contactId}>
                <label
                  className={`flex min-h-tap cursor-pointer items-center gap-3 rounded-panel px-2 py-1.5 hover:bg-surface-hover ${checked ? 'bg-accent-soft' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onToggle(friend.contactId)}
                    className="h-5 w-5 shrink-0 accent-accent"
                  />
                  <AvatarBadge avatar={avatar} className="h-9 w-9 text-xs" />
                  <span className="ellipsis flex-1 text-sm text-text-primary" title={name}>
                    {name}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
