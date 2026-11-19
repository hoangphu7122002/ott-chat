import type { ConversationDto } from '@chat/contract/api/conversation';
import { useGroupAvatarUpload } from '@web/modules/chat/hooks/useGroupAvatarUpload';
import { conversationAvatar } from '@web/modules/chat/model/avatar';
import { useI18n } from '@web/shared/i18n';
import { AVATAR_SHAPE_CLASS, GROUP_GLYPH_PATH } from '@web/shared/model/avatar';
import { AvatarPicker } from '@web/shared/upload';

/**
 * The info drawer's group-photo section (release #11 C2, D-122). C1's drawer
 * mounts it from `infoSections.tsx`; it takes only the two fields of the
 * section context it reads, so it does not depend on the rest of that shape.
 *
 * Owner only (FR-2.6): anyone else sees nothing here rather than a control the
 * server would refuse — the server still refuses it (`403`), this is only
 * about not offering it.
 *
 * The avatar is `conversationAvatar`'s, the same one the list row and the
 * thread header draw; the upload only ever changes the `imageUrl` it is fed.
 */
export interface GroupAvatarEditorProps {
  readonly conversation: ConversationDto;
  readonly isOwner: boolean;
}

export function GroupAvatarEditor({ conversation, isOwner }: GroupAvatarEditorProps) {
  if (conversation.kind !== 'group' || !isOwner || conversation.left === true) return null;
  return <GroupAvatarEditorBody conversation={conversation} />;
}

/** Split out so the hooks below run only for an owner, and always in the same order. */
function GroupAvatarEditorBody({ conversation }: { readonly conversation: ConversationDto }) {
  const { t } = useI18n();
  const upload = useGroupAvatarUpload(conversation.id);
  const avatar = conversationAvatar(conversation);

  return (
    <section aria-labelledby="group-avatar-title" className="min-w-0 space-y-3 px-4 py-3">
      <h3 id="group-avatar-title" className="text-sm font-semibold text-text-secondary">
        {t('avatar.groupTitle')}
      </h3>
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <span
          aria-label={t('avatar.groupTitle')}
          className={`relative flex h-avatar-lg w-avatar-lg shrink-0 items-center justify-center overflow-hidden text-base font-semibold text-accent-contrast select-none ${AVATAR_SHAPE_CLASS[avatar.shape]}`}
          style={{ backgroundColor: avatar.color }}
        >
          {avatar.initials ?? (
            <svg viewBox="0 0 24 24" aria-hidden="true" className="h-6 w-6 fill-current">
              <path d={GROUP_GLYPH_PATH} />
            </svg>
          )}
          {avatar.imageUrl !== null && (
            <img
              key={avatar.imageUrl}
              src={avatar.imageUrl}
              alt=""
              onError={(event) => {
                event.currentTarget.style.display = 'none';
              }}
              className="absolute inset-0 h-full w-full object-cover"
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <AvatarPicker target={upload.target} shape={avatar.shape} onSaved={upload.refresh} />
        </div>
      </div>
    </section>
  );
}
