import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ApiResultError } from '@web/api';
import { AvatarBadge } from '@web/modules/people/components/AvatarBadge';
import {
  useAcceptFriendRequest,
  useBlocksQuery,
  useCancelFriendRequest,
  useDeclineFriendRequest,
  useFriendRequestsQuery,
  useUnblock,
} from '@web/modules/people/hooks/usePeople';
import { blockAwareErrorText } from '@web/modules/people/model/people';
import type { FriendRequestDirection } from '@web/modules/people/types';
import { personAvatar } from '@web/shared/model/avatar';
import { EmptyState, emptyActionClass } from '@web/shared/components/EmptyState';
import { useI18n } from '@web/shared/i18n';
import type { FailureText, MessageKey } from '@web/shared/i18n';

const cardClass = 'overflow-hidden rounded-panel border border-hairline bg-panel-bg';
const rowClass = 'flex min-w-0 items-center gap-3 px-4 py-2';
const sectionTitleClass = 'block px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted';
const primaryClass =
  'tap-target shrink-0 rounded-field bg-accent px-3 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:opacity-50';
const quietClass =
  'tap-target shrink-0 rounded-field px-3 text-sm font-semibold text-text-secondary transition-colors hover:bg-surface-hover disabled:opacity-50';

/**
 * The friend-request inbox (release #11 C3, D-120): what others asked you,
 * what you asked and are still waiting on, and who you blocked. Each person's
 * name opens their profile.
 */
export function FriendRequestsPage() {
  const { text } = useI18n();
  const [failure, setFailure] = useState<FailureText | null>(null);
  const onError = (error: unknown) =>
    setFailure(
      error instanceof ApiResultError ? blockAwareErrorText(error.apiError) : { key: 'people.actionFailed' },
    );

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <RequestList direction="incoming" onError={onError} />
      <RequestList direction="outgoing" onError={onError} />
      <BlockedList onError={onError} />
      {failure !== null && (
        <p role="alert" className="px-1 text-sm text-danger">
          {text(failure)}
        </p>
      )}
    </div>
  );
}

const TITLE: Readonly<Record<FriendRequestDirection, MessageKey>> = {
  incoming: 'people.incoming',
  outgoing: 'people.outgoing',
};
const EMPTY: Readonly<Record<FriendRequestDirection, MessageKey>> = {
  incoming: 'people.noIncoming',
  outgoing: 'people.noOutgoing',
};

function PersonLink({ userId, name }: { readonly userId: string; readonly name: string }) {
  return (
    <Link
      to="/u/$userId"
      params={{ userId }}
      className="-my-3 ellipsis min-w-0 flex-1 py-3 text-sm font-medium text-text-primary hover:underline"
    >
      {name}
    </Link>
  );
}

function Section({
  id,
  titleKey,
  count,
  children,
}: {
  readonly id: string;
  readonly titleKey: MessageKey;
  readonly count?: number | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={sectionTitleClass}>
        {t(titleKey)}
        {count !== undefined && count > 0 && <span className="ml-1 tabular-nums">({count})</span>}
      </h2>
      {children}
    </section>
  );
}

function RequestList({
  direction,
  onError,
}: {
  readonly direction: FriendRequestDirection;
  readonly onError: (error: unknown) => void;
}) {
  const { t } = useI18n();
  const requests = useFriendRequestsQuery(direction);
  const accept = useAcceptFriendRequest();
  const decline = useDeclineFriendRequest();
  const cancel = useCancelFriendRequest();
  const busy = accept.isPending || decline.isPending || cancel.isPending;

  return (
    <Section id={`requests-${direction}`} titleKey={TITLE[direction]} count={requests.data?.length}>
      {requests.isPending && (
        <p className="px-1 text-sm text-text-secondary">{t('people.requestsLoading')}</p>
      )}
      {requests.isError && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('people.requestsLoadFailed')}
        </p>
      )}
      {requests.isSuccess && (
        <ul className={`${cardClass} divide-y divide-hairline`}>
          {requests.data.length === 0 && (
            <li>
              <EmptyState
                illustration="requests"
                compact
                {...(direction === 'incoming' && {
                  action: (
                    <Link to="/contacts" className={emptyActionClass}>
                      {t('contacts.emptyCta')}
                    </Link>
                  ),
                })}
              >
                {t(EMPTY[direction])}
              </EmptyState>
            </li>
          )}
          {requests.data.map((request) => (
            <li key={request.id} className={rowClass}>
              <AvatarBadge
                avatar={personAvatar({
                  userId: request.other.id,
                  displayName: request.other.displayName,
                  avatarUrl: request.other.avatarUrl,
                })}
              />
              <PersonLink userId={request.other.id} name={request.other.displayName} />
              <span className="flex shrink-0 items-center gap-1">
                {direction === 'incoming' ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      className={primaryClass}
                      onClick={() => accept.mutate(request.id, { onError })}
                    >
                      {t('people.accept')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className={quietClass}
                      onClick={() => decline.mutate(request.id, { onError })}
                    >
                      {t('people.decline')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className={quietClass}
                    onClick={() => cancel.mutate(request.id, { onError })}
                  >
                    {t('people.cancelRequest')}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function BlockedList({ onError }: { readonly onError: (error: unknown) => void }) {
  const { t } = useI18n();
  const blocks = useBlocksQuery();
  const unblock = useUnblock();

  return (
    <Section id="requests-blocked" titleKey="people.blockedList">
      {blocks.isPending && <p className="px-1 text-sm text-text-secondary">{t('people.requestsLoading')}</p>}
      {blocks.isError && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('people.requestsLoadFailed')}
        </p>
      )}
      {blocks.isSuccess && (
        <ul className={`${cardClass} divide-y divide-hairline`}>
          {blocks.data.length === 0 && (
            <li className="px-4 py-3 text-sm text-text-muted">{t('people.noBlocked')}</li>
          )}
          {blocks.data.map((blocked) => (
            <li key={blocked.userId} className={rowClass}>
              <AvatarBadge
                avatar={personAvatar({ userId: blocked.userId, displayName: blocked.displayName })}
              />
              <PersonLink userId={blocked.userId} name={blocked.displayName} />
              <button
                type="button"
                disabled={unblock.isPending}
                className={quietClass}
                onClick={() => unblock.mutate(blocked.userId, { onError })}
              >
                {t('people.unblock')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
