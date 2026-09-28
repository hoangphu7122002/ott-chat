import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { apiErrorText } from '@web/api';
// The hook file, not the module index: the index exports ContactsPage, which
// imports chat, and dependency-cruiser rejects the cycle.
import { useContactsQuery } from '@web/modules/contacts/hooks/useContacts';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { GROUP_NAME_MAX, isValidGroupName } from '@web/modules/chat/model/group-admin';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { FriendPicker } from './FriendPicker';
import { Sheet, primaryButton, secondaryButton } from './Sheet';

/**
 * "New group" (FR-2.1, C1): a name and at least one friend, then
 * `createGroup` and straight into the new thread. Friends are `GET /contacts`,
 * which lists friends only under D-120. The caller becomes the owner, so they
 * are not in the picker.
 */
export function CreateGroupDialog({ onClose }: { readonly onClose: () => void }) {
  const { t, tp, text } = useI18n();
  const chatService = useChatService();
  const navigate = useNavigate();
  const setConversations = useConversationsStore((state) => state.setConversations);
  const friends = useContactsQuery();

  const [name, setName] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [touched, setTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<FailureText | null>(null);

  const nameOk = isValidGroupName(name);
  const canSubmit = nameOk && selected.size > 0 && !creating;

  const toggle = (userId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const submit = async () => {
    setTouched(true);
    if (!canSubmit) return;
    setCreating(true);
    setError(null);
    const result = await chatService.createGroup(name.trim(), [...selected]);
    if (!result.ok) {
      setCreating(false);
      setError(apiErrorText(result.error));
      return;
    }
    const list = await chatService.listConversations();
    if (list.ok) setConversations(list.value);
    onClose();
    void navigate({ to: '/c/$conversationId', params: { conversationId: result.value.id } });
  };

  return (
    <Sheet
      title={t('group.create.title')}
      onClose={onClose}
      footer={
        <>
          {selected.size > 0 && (
            <span className="mr-auto text-xs text-text-secondary">
              {tp('group.create.selected', selected.size)}
            </span>
          )}
          <button type="button" onClick={onClose} className={secondaryButton}>
            {t('group.cancel')}
          </button>
          <button type="submit" form="create-group-form" disabled={creating} className={primaryButton}>
            {creating ? t('group.create.creating') : t('group.create.submit')}
          </button>
        </>
      }
    >
      <form
        id="create-group-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-text-primary">{t('group.create.nameLabel')}</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={GROUP_NAME_MAX + 20}
            placeholder={t('group.create.namePlaceholder')}
            aria-invalid={touched && !nameOk}
            className="h-11 rounded-field border border-hairline bg-panel-bg px-4 text-sm focus:outline-2 focus:outline-accent"
          />
          {touched && !nameOk && <span className="text-xs text-danger">{t('group.create.nameInvalid')}</span>}
        </label>

        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-semibold text-text-primary">
            {t('group.create.pickFriends')}
          </legend>
          {touched && selected.size === 0 && (
            <span className="text-xs text-danger">{t('group.create.pickAtLeastOne')}</span>
          )}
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
              friends={friends.data}
              selected={selected}
              onToggle={toggle}
              disabled={creating}
              emptyText={t('group.friends.empty')}
            />
          )}
        </fieldset>

        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {t('group.create.failed', { reason: text(error) })}
          </p>
        )}
      </form>
    </Sheet>
  );
}
