import { useMemo } from 'react';
import type { MemberDto } from '@chat/contract/api/member';
import { useAuthContext } from '@web/modules/auth';
import { nameByUserId } from '@web/modules/chat/model/display-name';
import { systemLineText, threadSystemNames, unresolvedPeople } from '@web/modules/chat/model/system-line';
import { fullTime } from '@web/modules/chat/model/message-time';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import { useReadStateStore } from '@web/stores/readStateStore';

const EMPTY: readonly MemberDto[] = [];

/**
 * A group change in the thread (D-121, C1): "An added Bình". It is drawn
 * centred and small, on the same ground as the date chip, because it is
 * history about the room rather than something somebody said. No side, no
 * avatar, no receipt, no reactions. `thread-layout.ts` keeps it out of runs
 * and receipts before those rules run.
 *
 * Names (QA-5) come from `threadSystemNames`: the message's own
 * `systemPeople` first, then the members page (`items` + `formerMembers`),
 * then the actor's `senderDisplayName`. All are current names (FR-1.3). If
 * somebody still can't be named while the members page is loading, the line
 * is a neutral placeholder, never "Unknown user" painted and then corrected.
 * Once everything has loaded, an id with no profile at all reads "someone".
 */
export function SystemLine({ message }: { readonly message: ChatMessage }) {
  const { t, tp, locale } = useI18n();
  const auth = useAuthContext();
  const me = auth.status === 'signedIn' ? auth.user.id : '';
  const loadedItems = useReadStateStore((state) => state.membersByConversation[message.conversationId]);
  const former = useReadStateStore(
    (state) => state.formerMembersByConversation[message.conversationId] ?? EMPTY,
  );
  const items = loadedItems ?? EMPTY;
  const known = useMemo(() => nameByUserId(items, former), [items, former]);

  const sent = message.status === 'sent' ? message : undefined;
  const event = sent?.system;
  const names = useMemo(() => (sent === undefined ? known : threadSystemNames(sent, known)), [sent, known]);
  if (event === undefined) return null;

  const waiting = loadedItems === undefined && unresolvedPeople(event, names, me).length > 0;

  const text = systemLineText(
    event,
    { me, names, unknown: t('group.someone') },
    { t, tp },
    { createdAt: message.createdAt, locale },
  );

  return (
    <div className="my-2 flex justify-center px-6">
      {waiting ? (
        <span
          aria-hidden="true"
          data-system-pending="true"
          className="block h-[1.375rem] w-48 max-w-full animate-pulse rounded-pill bg-panel-bg/70"
        />
      ) : (
        <p className="max-w-full rounded-pill bg-panel-bg/70 px-3 py-1 text-center text-xs leading-vn text-text-secondary">
          {event.type === 'call_ended' ? (
            <time dateTime={message.createdAt} title={fullTime(message.createdAt, locale)}>
              {text}
            </time>
          ) : (
            text
          )}
        </p>
      )}
    </div>
  );
}
