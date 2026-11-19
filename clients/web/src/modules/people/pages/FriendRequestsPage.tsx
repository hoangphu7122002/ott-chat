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
import { peopleActionErrorText } from '@web/modules/people/model/people';
import type { FriendRequestDirection } from '@web/modules/people/types';
import { personAvatar } from '@web/shared/model/avatar';
import { useI18n } from '@web/shared/i18n';
import type { FailureText, MessageKey } from '@web/shared/i18n';
import {
  Button,
  CardList,
  EmptyState,
  ListRow,
  PersonListSkeleton,
  SectionTitle,
  buttonClass,
} from '@web/shared/ui';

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
      error instanceof ApiResultError
        ? peopleActionErrorText(error.apiError)
        : { key: 'people.actionFailed' },
    );

  return (
    <div className="w-full space-y-6">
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
      className="-my-3 ellipsis min-w-0 flex-1 py-3 text-base font-medium text-text-primary hover:underline"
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
      <SectionTitle as="h2" id={id}>
        {t(titleKey)}
        {count !== undefined && count > 0 && <span className="ml-1 tabular-nums">({count})</span>}
      </SectionTitle>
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
      {requests.isPending && <PersonListSkeleton label={t('people.requestsLoading')} rows={2} />}
      {requests.isError && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('people.requestsLoadFailed')}
        </p>
      )}
      {requests.isSuccess && (
        <CardList>
          {requests.data.length === 0 && (
            <li>
              <EmptyState
                illustration="requests"
                compact
                message={t(EMPTY[direction])}
                {...(direction === 'incoming' && {
                  action: (
                    <Link to="/contacts" className={buttonClass('primary', 'lg')}>
                      {t('contacts.emptyCta')}
                    </Link>
                  ),
                })}
              />
            </li>
          )}
          {requests.data.map((request) => (
            <ListRow key={request.id}>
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
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() => accept.mutate(request.id, { onError })}
                    >
                      {t('people.accept')}
                    </Button>
                    <Button
                      variant="quiet"
                      disabled={busy}
                      onClick={() => decline.mutate(request.id, { onError })}
                    >
                      {t('people.decline')}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="quiet"
                    disabled={busy}
                    onClick={() => cancel.mutate(request.id, { onError })}
                  >
                    {t('people.cancelRequest')}
                  </Button>
                )}
              </span>
            </ListRow>
          ))}
        </CardList>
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
      {blocks.isPending && <PersonListSkeleton label={t('people.requestsLoading')} rows={2} />}
      {blocks.isError && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('people.requestsLoadFailed')}
        </p>
      )}
      {blocks.isSuccess && (
        <CardList>
          {blocks.data.length === 0 && <EmptyState variant="row" message={t('people.noBlocked')} />}
          {blocks.data.map((blocked) => (
            <ListRow key={blocked.userId}>
              <AvatarBadge
                avatar={personAvatar({ userId: blocked.userId, displayName: blocked.displayName })}
              />
              <PersonLink userId={blocked.userId} name={blocked.displayName} />
              <Button
                variant="quiet"
                disabled={unblock.isPending}
                onClick={() => unblock.mutate(blocked.userId, { onError })}
              >
                {t('people.unblock')}
              </Button>
            </ListRow>
          ))}
        </CardList>
      )}
    </Section>
  );
}
