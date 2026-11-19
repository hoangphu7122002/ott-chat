import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ApiResultError } from '@web/api';
import { AvatarBadge } from '@web/modules/people/components/AvatarBadge';
import { usePeopleSuggestionsQuery, useSendFriendRequest } from '@web/modules/people/hooks/usePeople';
import { peopleActionErrorText, searchRowOffer } from '@web/modules/people/model/people';
import type { FriendRequestDto } from '@web/modules/people/types';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { Button, CardList, ListRow, PersonListSkeleton, SectionTitle } from '@web/shared/ui';

/** How many suggestions show before "Show more": enough to act on, short enough not to bury the friends. */
export const SUGGESTIONS_PREVIEW = 5;

/**
 * "Người bạn có thể biết" (FR-1.15, D-160): friends of your friends, most mutual
 * friends first, each with Add and "N bạn chung". Mutual friends are the only
 * signal — nothing about who is online or what you have talked about.
 *
 * Quiet by design: with nothing to suggest, or when the server cannot be
 * reached, the section is simply absent (it is an extra, and an error banner
 * above someone's friends would be louder than the problem). A failed Add is
 * said, under the list.
 *
 * Add reuses the search results' rule (`searchRowOffer`): the row says "Request
 * sent" afterwards, and stays — the list is not refetched on send, only when
 * something else changes who may be suggested (accept, unfriend, block).
 */
export function PeopleYouMayKnow() {
  const { t, tp, text } = useI18n();
  const suggestions = usePeopleSuggestionsQuery();
  const send = useSendFriendRequest();
  const [sent, setSent] = useState<ReadonlyMap<string, FriendRequestDto['status']>>(new Map());
  const [expanded, setExpanded] = useState(false);
  const [failure, setFailure] = useState<FailureText | null>(null);

  if (suggestions.isPending) {
    return (
      <section aria-labelledby="suggestions-title">
        <SectionTitle as="h2" id="suggestions-title">
          {t('suggestions.title')}
        </SectionTitle>
        <PersonListSkeleton label={t('suggestions.loading')} rows={2} />
      </section>
    );
  }
  if (suggestions.isError || suggestions.data.length === 0) return null;

  const all = suggestions.data;
  const visible = expanded ? all : all.slice(0, SUGGESTIONS_PREVIEW);
  const hidden = all.length - SUGGESTIONS_PREVIEW;

  return (
    <section aria-labelledby="suggestions-title">
      <SectionTitle as="h2" id="suggestions-title">
        {t('suggestions.title')}
      </SectionTitle>
      <CardList>
        {visible.map((person) => {
          const offer = searchRowOffer(false, sent.get(person.id));
          return (
            <ListRow key={person.id}>
              <AvatarBadge
                avatar={personAvatar({
                  userId: person.id,
                  displayName: person.displayName,
                  avatarUrl: person.avatarUrl,
                })}
              />
              <Link
                to="/u/$userId"
                params={{ userId: person.id }}
                className="-my-3 min-w-0 flex-1 py-3 text-base text-text-primary hover:underline"
              >
                <span className="ellipsis block font-medium">{person.displayName}</span>
                <span className="ellipsis block text-xs text-text-secondary">
                  {tp('suggestions.mutual', person.mutualCount)}
                </span>
              </Link>
              {offer.add === 'add' ? (
                <Button
                  variant="accent-text"
                  className="px-2"
                  disabled={send.isPending}
                  aria-label={t('suggestions.addLabel', { name: person.displayName })}
                  onClick={() => {
                    setFailure(null);
                    send.mutate(person.id, {
                      onSuccess: (request) =>
                        setSent((current) => new Map(current).set(person.id, request.status)),
                      onError: (error) =>
                        setFailure(
                          error instanceof ApiResultError
                            ? peopleActionErrorText(error.apiError)
                            : { key: 'people.actionFailed' },
                        ),
                    });
                  }}
                >
                  {t('people.addFriend')}
                </Button>
              ) : (
                <span role="status" className="shrink-0 px-2 text-sm font-medium text-text-secondary">
                  {t(offer.add === 'friends' ? 'people.nowFriends' : 'people.requestSent')}
                </span>
              )}
            </ListRow>
          );
        })}
      </CardList>
      {hidden > 0 && (
        <div className="pt-1">
          <Button variant="quiet" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded}>
            {expanded ? t('suggestions.showLess') : t('suggestions.showMore', { count: hidden })}
          </Button>
        </div>
      )}
      {failure !== null && (
        <p role="alert" className="px-1 pt-2 text-sm text-danger">
          {text(failure)}
        </p>
      )}
    </section>
  );
}
