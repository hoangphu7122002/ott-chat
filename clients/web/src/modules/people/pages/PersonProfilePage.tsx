import { useState } from 'react';
import { Link, getRouteApi } from '@tanstack/react-router';
import { ApiResultError } from '@web/api';
import { useAuthContext } from '@web/modules/auth';
import { useOpenDirectConversation } from '@web/modules/chat/hooks/useOpenDirectConversation';
import { AvatarBadge } from '@web/modules/people/components/AvatarBadge';
import {
  useAcceptFriendRequest,
  useBlock,
  useCancelFriendRequest,
  useDeclineFriendRequest,
  useFriendRequestsQuery,
  useGroupsInCommonQuery,
  usePersonQuery,
  useSendFriendRequest,
  useUnblock,
  useUnfriend,
} from '@web/modules/people/hooks/usePeople';
import { blockAwareErrorText, pendingRequestWith, profileActions } from '@web/modules/people/model/people';
import type { ProfileAction } from '@web/modules/people/model/people';
import type { FriendshipState, UserProfileDto } from '@web/modules/people/types';
import { ConfirmDialog, useUndoToast } from '@web/shared/feedback';
import { groupAvatar, personAvatar } from '@web/shared/model/avatar';
import { useI18n } from '@web/shared/i18n';
import type { FailureText, MessageKey } from '@web/shared/i18n';

const routeApi = getRouteApi('/u/$userId');

const ACTION_LABEL: Readonly<Record<ProfileAction, MessageKey>> = {
  addFriend: 'people.addFriend',
  cancelRequest: 'people.cancelRequest',
  acceptRequest: 'people.accept',
  declineRequest: 'people.decline',
  message: 'people.message',
  unfriend: 'people.unfriend',
  block: 'people.block',
  unblock: 'people.unblock',
};

const STATE_LINE: Readonly<Partial<Record<FriendshipState, MessageKey>>> = {
  outgoing: 'people.stateOutgoing',
  incoming: 'people.stateIncoming',
  friends: 'people.stateFriends',
  blocked_by_me: 'people.stateBlocked',
};

/** The one action that is the point of each state; the rest are drawn quieter. */
const PRIMARY: ReadonlySet<ProfileAction> = new Set(['addFriend', 'acceptRequest', 'message', 'unblock']);

const primaryClass =
  'tap-target rounded-field bg-accent px-4 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:opacity-50';
const secondaryClass =
  'tap-target rounded-field border border-hairline px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover disabled:opacity-50';
const dangerClass =
  'tap-target rounded-field px-4 text-sm font-semibold text-danger transition-colors hover:bg-surface-hover disabled:opacity-50';
const cardClass = 'overflow-hidden rounded-panel border border-hairline bg-panel-bg';
const sectionTitleClass = 'block px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted';

/**
 * Another person's profile (release #11 C3, D-120): who they are, the groups
 * you share, and what you can do about the friendship. Never the email
 * (FR-1.5) — `UserProfileDto` does not carry one.
 */
export function PersonProfilePage() {
  const { t } = useI18n();
  const { userId } = routeApi.useParams();
  const auth = useAuthContext();
  const person = usePersonQuery(userId);
  const isMe = auth.status === 'signedIn' && auth.user.id === userId;

  if (person.isPending) {
    return <p className="px-1 text-sm text-text-secondary">{t('people.loading')}</p>;
  }
  if (person.isError) {
    const notFound =
      person.error instanceof ApiResultError &&
      (person.error.apiError.status === 404 || person.error.apiError.status === 400);
    return (
      <p role="alert" className="px-1 text-sm text-danger">
        {t(notFound ? 'people.notFound' : 'people.loadFailed')}
      </p>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <ProfileCard person={person.data} isMe={isMe} />
      {!isMe && <GroupsInCommon userId={userId} />}
    </div>
  );
}

function ProfileCard({ person, isMe }: { readonly person: UserProfileDto; readonly isMe: boolean }) {
  const { t, text } = useI18n();
  const state = person.friendship;
  const stateLine = STATE_LINE[state];

  return (
    <section
      aria-labelledby="person-name"
      className={`${cardClass} flex flex-col items-center gap-3 px-4 py-6 text-center`}
    >
      <AvatarBadge
        size="xl"
        avatar={personAvatar({
          userId: person.id,
          displayName: person.displayName,
          avatarUrl: person.avatarUrl,
        })}
      />
      <h2
        id="person-name"
        tabIndex={-1}
        className="max-w-full break-words text-lg font-semibold text-text-primary focus:outline-none"
      >
        {person.displayName}
      </h2>

      {isMe ? (
        <>
          <p className="text-sm text-text-secondary">{t('people.isYou')}</p>
          <Link to="/profile" className="text-sm font-semibold text-accent-fg hover:underline">
            {t('people.editProfile')}
          </Link>
        </>
      ) : (
        <>
          {stateLine !== undefined && <p className="text-sm text-text-secondary">{t(stateLine)}</p>}
          <ProfileActions person={person} renderError={text} />
        </>
      )}
    </section>
  );
}

function ProfileActions({
  person,
  renderError,
}: {
  readonly person: UserProfileDto;
  readonly renderError: (value: FailureText) => string;
}) {
  const { t } = useI18n();
  const state = person.friendship;
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [failure, setFailure] = useState<FailureText | null>(null);

  // Only asked for when the state has a request to act on: the profile says
  // *that* one is pending, and the list says *which* (its id).
  const incoming = useFriendRequestsQuery('incoming');
  const outgoing = useFriendRequestsQuery('outgoing');
  const request = pendingRequestWith(
    state === 'incoming' ? incoming.data : state === 'outgoing' ? outgoing.data : undefined,
    person.id,
  );

  const send = useSendFriendRequest();
  const accept = useAcceptFriendRequest();
  const decline = useDeclineFriendRequest();
  const cancel = useCancelFriendRequest();
  const unfriend = useUnfriend();
  const block = useBlock();
  const unblock = useUnblock();
  const directMessage = useOpenDirectConversation();
  // Reversible, so no dialog: cancelling a request is done at once and offers Undo.
  const undo = useUndoToast();

  const busy =
    send.isPending ||
    accept.isPending ||
    decline.isPending ||
    cancel.isPending ||
    unfriend.isPending ||
    block.isPending ||
    unblock.isPending ||
    directMessage.pendingUserId !== null;

  const onFailure = (error: unknown) => {
    setFailure(
      error instanceof ApiResultError ? blockAwareErrorText(error.apiError) : { key: 'people.actionFailed' },
    );
  };
  const run = (
    mutation: {
      mutate: (id: string, options: { onError: (e: unknown) => void; onSuccess?: () => void }) => void;
    },
    id: string,
    onSuccess?: () => void,
  ) => {
    setFailure(null);
    mutation.mutate(id, { onError: onFailure, ...(onSuccess === undefined ? {} : { onSuccess }) });
  };

  const perform = (action: ProfileAction) => {
    switch (action) {
      case 'addFriend':
        return run(send, person.id);
      case 'acceptRequest':
        return request && run(accept, request.id);
      case 'declineRequest':
        return request && run(decline, request.id);
      case 'cancelRequest':
        // A cancelled request is sent again by Undo: there is no un-cancel in
        // the API, and re-sending is what the person would do by hand.
        return (
          request &&
          run(cancel, request.id, () =>
            undo.show({
              message: t('people.requestCancelled'),
              onUndo: () => run(send, person.id),
            }),
          )
        );
      case 'message':
        setFailure(null);
        return directMessage.open(person.id);
      case 'unfriend':
        return run(unfriend, person.id);
      case 'block':
        return setConfirmingBlock(true);
      case 'unblock':
        return run(unblock, person.id);
    }
  };

  const needsRequest = (action: ProfileAction) =>
    action === 'acceptRequest' || action === 'declineRequest' || action === 'cancelRequest';

  const error = failure ?? directMessage.error;

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <div className="flex flex-wrap justify-center gap-2">
        {profileActions(state).map((action) => (
          <button
            key={action}
            type="button"
            onClick={() => perform(action)}
            disabled={busy || (needsRequest(action) && request === undefined)}
            className={
              PRIMARY.has(action)
                ? primaryClass
                : action === 'block' || action === 'unfriend'
                  ? dangerClass
                  : secondaryClass
            }
          >
            {t(ACTION_LABEL[action])}
          </button>
        ))}
      </div>

      {/* Blocking ends the friendship, and Undo could only unblock — it could not
          bring the friendship back — so it asks first, naming the person, and the
          button is "Chặn Huy", not "OK". */}
      {confirmingBlock && (
        <ConfirmDialog
          title={t('people.blockConfirmTitle', { name: person.displayName })}
          body={t('people.blockConfirmBody')}
          confirmLabel={t('people.blockConfirmLabel', { name: person.displayName })}
          cancelLabel={t('people.dialogCancel')}
          fallbackFocus={() => document.getElementById('person-name')}
          pending={block.isPending}
          error={failure === null ? null : renderError(failure)}
          onConfirm={() => {
            setFailure(null);
            block.mutate(person.id, {
              onError: onFailure,
              onSuccess: () => setConfirmingBlock(false),
            });
          }}
          onCancel={() => {
            setFailure(null);
            setConfirmingBlock(false);
          }}
        />
      )}

      {error !== null && !confirmingBlock && (
        <p role="alert" className="text-sm text-danger">
          {renderError(error)}
        </p>
      )}

      {undo.toastNode}
    </div>
  );
}

function GroupsInCommon({ userId }: { readonly userId: string }) {
  const { t } = useI18n();
  const groups = useGroupsInCommonQuery(userId);

  return (
    <section aria-labelledby="groups-in-common">
      <h3 id="groups-in-common" className={sectionTitleClass}>
        {t('people.groupsInCommon')}
      </h3>
      {groups.isPending && <p className="px-1 text-sm text-text-secondary">{t('people.requestsLoading')}</p>}
      {groups.isError && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('people.groupsLoadFailed')}
        </p>
      )}
      {groups.isSuccess && (
        <ul className={`${cardClass} divide-y divide-hairline`}>
          {groups.data.length === 0 && (
            <li className="px-4 py-3 text-sm text-text-muted">{t('people.noGroupsInCommon')}</li>
          )}
          {groups.data.map((group) => (
            <li key={group.id}>
              <Link
                to="/c/$conversationId"
                params={{ conversationId: group.id }}
                className="flex min-w-0 items-center gap-3 px-4 py-2 hover:bg-surface-hover"
              >
                <AvatarBadge
                  avatar={groupAvatar({
                    conversationId: group.id,
                    name: group.name,
                    avatarUrl: group.avatarUrl,
                  })}
                />
                <span className="ellipsis min-w-0 flex-1 text-sm text-text-primary">
                  {group.name ?? t('row.unnamedGroup')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
