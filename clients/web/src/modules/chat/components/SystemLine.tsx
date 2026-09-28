import { useMemo } from 'react';
import type { MemberDto } from '@chat/contract/api/member';
import { useAuthContext } from '@web/modules/auth';
import { nameByUserId } from '@web/modules/chat/model/display-name';
import { systemLineText } from '@web/modules/chat/model/system-line';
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
 * Names come from the members page already in `readStateStore` (`items` plus
 * `formerMembers`, since a removed member is in the second list). They are
 * current names (FR-1.3), never a snapshot.
 */
export function SystemLine({ message }: { readonly message: ChatMessage }) {
  const { t, tp } = useI18n();
  const auth = useAuthContext();
  const me = auth.status === 'signedIn' ? auth.user.id : '';
  const items = useReadStateStore((state) => state.membersByConversation[message.conversationId] ?? EMPTY);
  const former = useReadStateStore(
    (state) => state.formerMembersByConversation[message.conversationId] ?? EMPTY,
  );
  const names = useMemo(() => nameByUserId(items, former), [items, former]);

  const event = message.status === 'sent' ? message.system : undefined;
  if (event === undefined) return null;

  return (
    <div className="my-2 flex justify-center px-6">
      <p className="max-w-full rounded-pill bg-panel-bg/70 px-3 py-1 text-center text-xs leading-vn text-text-secondary">
        {systemLineText(event, { me, names }, { t, tp })}
      </p>
    </div>
  );
}
