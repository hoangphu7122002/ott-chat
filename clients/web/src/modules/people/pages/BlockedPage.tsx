import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ApiResultError } from '@web/api';
import { AvatarBadge } from '@web/modules/people/components/AvatarBadge';
import { useBlocksQuery, useUnblock } from '@web/modules/people/hooks/usePeople';
import { peopleActionErrorText } from '@web/modules/people/model/people';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { Button, CardList, EmptyState, ListRow, PersonListSkeleton } from '@web/shared/ui';

/**
 * The people you blocked (FR-1.14, D-120), with Unblock — Zalo's "Danh sách
 * chặn". Unblocking refreshes everything a block touched (`usePeopleMutation`
 * invalidates the people lists, the friends list and the suggestions), and says
 * nothing about friendship coming back, because it does not: the hint says so.
 * A name opens their profile, where Unblock is also offered.
 */
export function BlockedPage() {
  const { t, text } = useI18n();
  const blocks = useBlocksQuery();
  const unblock = useUnblock();
  const [failure, setFailure] = useState<FailureText | null>(null);

  return (
    <section aria-labelledby="blocked-title" className="w-full space-y-3">
      <div className="space-y-1 px-1">
        <h2 id="blocked-title" className="text-lg font-semibold text-text-primary">
          {t('people.blockedList')}
        </h2>
        <p className="text-sm text-text-secondary">{t('people.blockedHint')}</p>
      </div>

      {blocks.isPending && <PersonListSkeleton label={t('people.requestsLoading')} rows={2} />}
      {blocks.isError && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('people.requestsLoadFailed')}
        </p>
      )}
      {blocks.isSuccess && blocks.data.length === 0 && (
        <EmptyState illustration="contacts" compact message={t('people.noBlocked')} />
      )}
      {blocks.isSuccess && blocks.data.length > 0 && (
        <CardList>
          {blocks.data.map((blocked) => (
            <ListRow key={blocked.userId}>
              <AvatarBadge
                avatar={personAvatar({ userId: blocked.userId, displayName: blocked.displayName })}
              />
              <Link
                to="/u/$userId"
                params={{ userId: blocked.userId }}
                className="-my-3 ellipsis min-w-0 flex-1 py-3 text-base font-medium text-text-primary hover:underline"
              >
                {blocked.displayName}
              </Link>
              <Button
                variant="quiet"
                disabled={unblock.isPending}
                onClick={() => {
                  setFailure(null);
                  unblock.mutate(blocked.userId, {
                    onError: (error) =>
                      setFailure(
                        error instanceof ApiResultError
                          ? peopleActionErrorText(error.apiError)
                          : { key: 'people.actionFailed' },
                      ),
                  });
                }}
              >
                {t('people.unblock')}
              </Button>
            </ListRow>
          ))}
        </CardList>
      )}

      {failure !== null && (
        <p role="alert" className="px-1 text-sm text-danger">
          {text(failure)}
        </p>
      )}
    </section>
  );
}
