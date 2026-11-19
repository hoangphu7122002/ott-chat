import { useState } from 'react';
import { conversationAvatar } from '@web/modules/chat/model/avatar';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { GROUP_NAME_MAX, isValidGroupName } from '@web/modules/chat/model/group-admin';
import { useGroupAdmin } from '@web/modules/chat/hooks/useGroupAdmin';
import { useI18n } from '@web/shared/i18n';
import { AvatarBadge } from './AvatarBadge';
import type { InfoSectionContext } from './infoContext';
import { Sheet, primaryButton, secondaryButton } from './Sheet';

/** The drawer's first section (C1): the conversation's face and name, and Rename for the owner. */
export function InfoHeaderSection({ ctx }: { readonly ctx: InfoSectionContext }) {
  const { t, tp } = useI18n();
  const { conversation, members, membersLoaded, isOwner } = ctx;
  const isGroup = conversation.kind === 'group';
  const [renaming, setRenaming] = useState(false);

  const title = isGroup
    ? conversation.name?.trim() || t('row.unnamedGroup')
    : conversation.peerUserId === null
      ? t('row.directMessage')
      : personName(conversation.peerDisplayName, t(UNKNOWN_PERSON_KEY));

  return (
    <section aria-label={title} className="flex flex-col items-center gap-2 px-pane-x py-5 text-center">
      <AvatarBadge avatar={conversationAvatar(conversation)} className="h-20 w-20 text-2xl" />
      <h3 className="max-w-full text-lg font-semibold leading-vn break-words text-text-primary">{title}</h3>
      {isGroup && membersLoaded && members.length > 0 && (
        <p className="text-sm text-text-secondary">{tp('thread.members', members.length)}</p>
      )}
      {isGroup && isOwner && conversation.left !== true && (
        <button
          type="button"
          onClick={() => setRenaming(true)}
          className="tap-target flex items-center gap-1.5 rounded-field px-3 text-sm font-semibold text-accent-fg hover:bg-surface-hover"
        >
          <svg
            viewBox="0 0 20 20"
            aria-hidden="true"
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path d="M13.5 3.5l3 3L7 16H4v-3l9.5-9.5Z" strokeLinejoin="round" />
          </svg>
          {t('group.rename.action')}
        </button>
      )}
      {renaming && (
        <RenameSheet
          conversationId={conversation.id}
          current={conversation.name ?? ''}
          onClose={() => setRenaming(false)}
        />
      )}
    </section>
  );
}

function RenameSheet({
  conversationId,
  current,
  onClose,
}: {
  readonly conversationId: string;
  readonly current: string;
  readonly onClose: () => void;
}) {
  const { t, text } = useI18n();
  const admin = useGroupAdmin(conversationId);
  const [name, setName] = useState(current);
  const valid = isValidGroupName(name);
  const unchanged = name.trim() === current.trim();

  const save = async () => {
    if (!valid || unchanged) return;
    if (await admin.rename(name)) onClose();
  };

  return (
    <Sheet
      title={t('group.rename.action')}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryButton}>
            {t('group.cancel')}
          </button>
          <button
            type="submit"
            form="rename-group-form"
            disabled={!valid || unchanged || admin.pending !== null}
            className={primaryButton}
          >
            {t('group.save')}
          </button>
        </>
      }
    >
      <form
        id="rename-group-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="flex flex-col gap-1.5"
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">{t('group.create.nameLabel')}</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={GROUP_NAME_MAX + 20}
            aria-invalid={!valid}
            className="h-11 rounded-field border border-hairline bg-panel-bg px-4 text-sm focus:outline-2 focus:outline-accent"
          />
        </label>
        {!valid && <span className="text-xs text-danger">{t('group.create.nameInvalid')}</span>}
        {admin.error !== null && (
          <p role="alert" className="text-sm text-danger">
            {t('group.actionFailed', { reason: text(admin.error) })}
          </p>
        )}
      </form>
    </Sheet>
  );
}
