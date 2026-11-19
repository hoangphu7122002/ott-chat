import { useId, useMemo, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import type { MemberDto } from '@chat/contract/api/member';
// The hook file, not the module index: the index exports ContactsPage, which
// imports chat, and dependency-cruiser rejects the cycle.
import { useContactsQuery } from '@web/modules/contacts/hooks/useContacts';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useGroupAdmin } from '@web/modules/chat/hooks/useGroupAdmin';
import type { GroupAdmin } from '@web/modules/chat/hooks/useGroupAdmin';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import {
  addableFriends,
  groupPermissions,
  memberCount,
  memberActions,
  sortMembers,
} from '@web/modules/chat/model/group-admin';
import type { GroupPermissions } from '@web/modules/chat/model/group-admin';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useI18n } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { AvatarBadge } from './AvatarBadge';
import { FriendPicker } from './FriendPicker';
import type { InfoSectionContext } from './infoContext';
import { Sheet, dangerButton, primaryButton, secondaryButton } from './Sheet';

type Pending =
  | { readonly kind: 'menu'; readonly member: MemberDto }
  | { readonly kind: 'remove'; readonly member: MemberDto }
  | { readonly kind: 'owner'; readonly member: MemberDto }
  | { readonly kind: 'add' }
  | { readonly kind: 'leave' }
  | null;

/**
 * The members section (C1, FR-2.3–2.7). Lists `items` and only `items`
 * (plan §4): a former member is never listed, counted or offered. Owner-only
 * controls are rendered only for the owner (`model/group-admin.ts`). Leave is
 * for everyone, and when the owner cannot leave yet, the reason is shown next
 * to the button rather than just greying it out.
 */
export function MembersSection({ ctx }: { readonly ctx: InfoSectionContext }) {
  const { conversation, members, me, membersLoaded } = ctx;
  const { t, text, locale } = useI18n();
  const admin = useGroupAdmin(conversation.id);
  const [open, setOpen] = useState<Pending>(null);
  const navigate = useNavigate();
  const chatService = useChatService();
  const setConversations = useConversationsStore((state) => state.setConversations);
  const leaveReasonId = useId();
  const groupName = conversation.name ?? t('row.unnamedGroup');

  const permissions = groupPermissions(conversation, membersLoaded ? members : undefined, me.userId);
  const count = memberCount(membersLoaded ? members : undefined);
  const sorted = useMemo(
    () => sortMembers(members, conversation, me.userId, locale),
    [members, conversation, me.userId, locale],
  );

  // D-163: out of the group, there is no roster to read and nothing to administer.
  if (conversation.kind !== 'group' || conversation.left === true) return null;

  const nameOf = (member: MemberDto) =>
    member.userId === me.userId ? t('group.you') : personName(member.displayName, t(UNKNOWN_PERSON_KEY));

  const leave = async () => {
    if (!(await admin.leave())) return;
    setOpen(null);
    const list = await chatService.listConversations();
    if (list.ok) setConversations(list.value);
    void navigate({ to: '/', replace: true });
  };

  return (
    <section aria-labelledby="info-members-title" className="flex flex-col py-3">
      <div className="flex items-center justify-between gap-2 px-pane-x pb-1">
        <h3 id="info-members-title" className="text-sm font-semibold text-text-primary">
          {t('group.members.title')}
          {count !== null && <> · {count}</>}
        </h3>
        {permissions.canAdd && (
          <button
            type="button"
            onClick={() => setOpen({ kind: 'add' })}
            className="tap-target flex items-center gap-1 rounded-field px-3 text-sm font-semibold text-accent-fg hover:bg-surface-hover"
          >
            <span aria-hidden="true" className="text-lg leading-none">
              +
            </span>
            {t('group.members.add')}
          </button>
        )}
      </div>

      {!membersLoaded && (
        <p role="status" aria-busy="true" className="px-pane-x py-3 text-sm text-text-muted">
          {t('group.members.loading')}
        </p>
      )}

      <ul className="flex flex-col">
        {sorted.map((member) => {
          const name = nameOf(member);
          const isOwnerRow = member.userId === conversation.ownerId || member.role === 'owner';
          const actions = memberActions(permissions, member, me.userId);
          const avatar = personAvatar({
            userId: member.userId,
            displayName: member.displayName,
            avatarUrl: member.avatarUrl ?? null,
          });
          // C3: the person block opens their profile (/u/$userId), except your own row.
          const person = (
            <>
              <AvatarBadge avatar={avatar} className="h-10 w-10 text-sm" />
              <div className="flex min-w-0 flex-col">
                <span className="ellipsis text-sm text-text-primary" title={name}>
                  {name}
                </span>
                {isOwnerRow && <span className="text-xs text-accent-fg">{t('group.members.owner')}</span>}
              </div>
            </>
          );
          return (
            <li key={member.userId} className="flex min-h-tap items-center gap-3 px-pane-x py-1.5">
              {member.userId === me.userId ? (
                <div className="flex min-w-0 flex-1 items-center gap-3">{person}</div>
              ) : (
                <Link
                  to="/u/$userId"
                  params={{ userId: member.userId }}
                  className="flex min-h-tap min-w-0 flex-1 items-center gap-3 rounded-field hover:bg-surface-hover"
                >
                  {person}
                </Link>
              )}
              {(actions.canRemove || actions.canMakeOwner) && (
                <button
                  type="button"
                  onClick={() => setOpen({ kind: 'menu', member })}
                  aria-label={t('group.members.actionsFor', { name })}
                  aria-haspopup="dialog"
                  className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="currentColor">
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {permissions.canOfferLeave && (
        <div className="mt-2 flex flex-col gap-1.5 border-t border-hairline px-pane-x pt-3">
          <button
            type="button"
            onClick={() => setOpen({ kind: 'leave' })}
            disabled={permissions.leaveBlock !== null}
            aria-describedby={
              permissions.leaveBlock === 'ownerMustTransfer' || permissions.leaveBlock === 'ownerAlone'
                ? leaveReasonId
                : undefined
            }
            className="tap-target flex items-center gap-2 self-start rounded-field px-3 text-sm font-semibold text-danger hover:bg-danger/10 disabled:text-text-muted disabled:hover:bg-transparent"
          >
            {t('group.leave.action')}
          </button>
          {(permissions.leaveBlock === 'ownerMustTransfer' || permissions.leaveBlock === 'ownerAlone') && (
            <p id={leaveReasonId} className="px-3 text-xs leading-vn text-text-secondary">
              {t(
                permissions.leaveBlock === 'ownerMustTransfer'
                  ? 'group.leave.ownerMustTransfer'
                  : 'group.leave.ownerAlone',
              )}
            </p>
          )}
        </div>
      )}

      {admin.error !== null && open === null && (
        <p role="alert" className="px-pane-x pt-2 text-sm text-danger">
          {t('group.actionFailed', { reason: text(admin.error) })}
        </p>
      )}

      {open?.kind === 'menu' && (
        <MemberMenu
          name={nameOf(open.member)}
          permissions={permissions}
          onRemove={() => setOpen({ kind: 'remove', member: open.member })}
          onMakeOwner={() => setOpen({ kind: 'owner', member: open.member })}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'remove' && (
        <ConfirmSheet
          title={t('group.members.remove')}
          body={t('group.members.confirmRemove', { name: nameOf(open.member) })}
          confirmLabel={t('group.members.remove')}
          danger
          admin={admin}
          onConfirm={() => admin.remove(open.member.userId)}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'owner' && (
        <ConfirmSheet
          title={t('group.members.makeOwner')}
          body={t('group.members.confirmMakeOwner', { name: nameOf(open.member) })}
          confirmLabel={t('group.members.makeOwner')}
          admin={admin}
          onConfirm={() => admin.makeOwner(open.member.userId)}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'leave' && (
        <ConfirmSheet
          // Names the group: "Rời “Nhóm bạn”?", and the button stays the verb.
          title={t('group.leave.confirmTitle', { name: groupName })}
          body={t('group.leave.confirmNamed', { name: groupName })}
          confirmLabel={t('group.leave.action')}
          danger
          admin={admin}
          onConfirm={async () => {
            await leave();
            return false; // `leave` closes and navigates on success itself
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'add' && <AddMembersSheet ctx={ctx} admin={admin} onClose={() => setOpen(null)} />}
    </section>
  );
}

function MemberMenu({
  name,
  permissions,
  onRemove,
  onMakeOwner,
  onClose,
}: {
  readonly name: string;
  readonly permissions: GroupPermissions;
  readonly onRemove: () => void;
  readonly onMakeOwner: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  if (!permissions.isOwner) return null;
  return (
    <Sheet
      title={t('group.members.actionsFor', { name })}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose} className={secondaryButton}>
          {t('group.cancel')}
        </button>
      }
    >
      <div className="flex flex-col">
        <button
          type="button"
          onClick={onMakeOwner}
          className="flex min-h-tap items-center rounded-panel px-3 text-left text-sm text-text-primary hover:bg-surface-hover"
        >
          {t('group.members.makeOwner')}
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="flex min-h-tap items-center rounded-panel px-3 text-left text-sm text-danger hover:bg-danger/10"
        >
          {t('group.members.remove')}
        </button>
      </div>
    </Sheet>
  );
}

function ConfirmSheet({
  title,
  body,
  confirmLabel,
  danger = false,
  admin,
  onConfirm,
  onClose,
}: {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly danger?: boolean;
  readonly admin: GroupAdmin;
  /** Resolves `true` to close the sheet. */
  onConfirm(): Promise<boolean>;
  readonly onClose: () => void;
}) {
  const { t, text } = useI18n();
  const busy = admin.pending !== null;
  return (
    <Sheet
      title={title}
      onClose={() => {
        admin.clearError();
        onClose();
      }}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryButton}>
            {t('group.cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void onConfirm().then((done) => {
                if (done) onClose();
              });
            }}
            className={danger ? dangerButton : primaryButton}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm leading-vn text-text-primary">{body}</p>
      {admin.error !== null && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t('group.actionFailed', { reason: text(admin.error) })}
        </p>
      )}
    </Sheet>
  );
}

function AddMembersSheet({
  ctx,
  admin,
  onClose,
}: {
  readonly ctx: InfoSectionContext;
  readonly admin: GroupAdmin;
  readonly onClose: () => void;
}) {
  const { t, tp, text } = useI18n();
  const friends = useContactsQuery();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [partial, setPartial] = useState<string | null>(null);
  const candidates = useMemo(
    () => addableFriends(friends.data ?? [], ctx.members),
    [friends.data, ctx.members],
  );
  const busy = admin.pending === 'add';

  const toggle = (userId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const submit = async () => {
    const ids = [...selected];
    const { added, error } = await admin.addMany(ids);
    if (error === null) {
      onClose();
      return;
    }
    // Keep only who did not get in, and say how far it got.
    setSelected(new Set(ids.slice(added)));
    setPartial(t('group.add.partial', { added, total: ids.length, reason: text(error) }));
  };

  return (
    <Sheet
      title={t('group.add.title')}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryButton}>
            {t('group.cancel')}
          </button>
          <button
            type="button"
            disabled={selected.size === 0 || busy}
            onClick={() => void submit()}
            className={primaryButton}
          >
            {busy
              ? t('group.add.adding')
              : selected.size === 0
                ? t('group.members.add')
                : tp('group.add.submit', selected.size)}
          </button>
        </>
      }
    >
      {friends.isPending ? (
        <p role="status" className="py-4 text-center text-sm text-text-muted">
          {t('group.friends.loading')}
        </p>
      ) : friends.isError ? (
        <p role="alert" className="py-4 text-center text-sm text-danger">
          {t('group.friends.loadFailed')}
        </p>
      ) : (
        <FriendPicker
          friends={candidates}
          selected={selected}
          onToggle={toggle}
          disabled={busy}
          emptyText={friends.data.length === 0 ? t('group.friends.empty') : t('group.friends.noneLeft')}
        />
      )}
      {partial !== null && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {partial}
        </p>
      )}
    </Sheet>
  );
}
