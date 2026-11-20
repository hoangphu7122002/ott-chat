import { useId, useMemo, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useI18n } from '@web/shared/i18n';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessageActionsStore } from '@web/stores/messageActionsStore';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { conversationLabel } from '@web/modules/chat/model/conversation-label';
import { forwardTargets, pinPreview } from '@web/modules/chat/model/message-actions';
import type { SentMessage } from '@web/modules/chat/model/types';
import { formatDuration } from '@web/modules/chat/model/voice-media';
import { Sheet, primaryButton, secondaryButton } from './info/Sheet';

/**
 * Pick a conversation, forward the message there (FR-5.10, D-144). Mounted once
 * by the thread; open exactly when `messageActionsStore.forwarding` is set,
 * which the message popover's Forward row does.
 *
 * A `Sheet` — a native `<dialog>`, so focus is trapped, the page behind is
 * inert and Escape closes it without anything rebuilt here. Every conversation
 * but the one the message is in is a radio (one choice, arrow keys, and each
 * row a 44px target); **Forward** sends, and the same `clientMsgId` is reused
 * for a retry after a failure, so a request that succeeded but whose answer was
 * lost cannot post the message twice (FR-3.8).
 *
 * After it succeeds the conversation list is read again — the target's preview
 * and order are the server's to compute — and the sheet says so, instead of
 * vanishing: a silent close would leave the sender unsure it went.
 */
export function ForwardDialog() {
  const forwarding = useMessageActionsStore((state) => state.forwarding);
  if (forwarding === null) return null;
  // Keyed on the message, so opening it for another one starts from a blank choice.
  return <ForwardSheet key={forwarding.id} message={forwarding} />;
}

function ForwardSheet({ message }: { readonly message: SentMessage }) {
  const { t, text } = useI18n();
  const chatService = useChatService();
  const close = useMessageActionsStore((state) => state.closeForward);
  const conversations = useConversationsStore((state) => state.conversations);
  const setConversations = useConversationsStore((state) => state.setConversations);
  const groupId = useId();

  const targets = useMemo(
    () => forwardTargets(conversations, message.conversationId),
    [conversations, message.conversationId],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<FailureText | null>(null);
  // One id per forward attempt, kept across retries: see the header.
  const [clientMsgId] = useState(() => crypto.randomUUID());

  const preview = pinPreview(message);
  const previewText =
    preview.kind === 'text'
      ? preview.text
      : preview.kind === 'audio' && preview.durationMs !== undefined
        ? `${t(preview.key)} · ${formatDuration(preview.durationMs)}`
        : preview.kind === 'poll'
          ? `${t(preview.key)}: ${preview.text}`
          : t(preview.key);

  const send = async () => {
    if (chosen === null || sending) return;
    setSending(true);
    setError(null);
    const result = await chatService.forwardMessage(message.conversationId, message.id, chosen, clientMsgId);
    setSending(false);
    if (!result.ok) {
      setError(apiErrorText(result.error));
      return;
    }
    const target = conversations.find((conversation) => conversation.id === chosen);
    setSentTo(target === undefined ? '' : conversationLabel(target, t));
    const list = await chatService.listConversations();
    if (list.ok) setConversations(list.value);
  };

  return (
    <Sheet
      title={t('forward.title')}
      onClose={close}
      footer={
        sentTo === null ? (
          <>
            <button type="button" onClick={close} className={secondaryButton}>
              {t('forward.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void send()}
              disabled={chosen === null || sending}
              className={primaryButton}
            >
              {sending ? t('forward.sending') : t('forward.send')}
            </button>
          </>
        ) : (
          <button type="button" onClick={close} className={primaryButton}>
            {t('forward.done')}
          </button>
        )
      }
    >
      <blockquote className="mb-3 rounded-field border-l-2 border-accent bg-surface-hover px-3 py-2 text-sm text-text-secondary">
        <span className="line-clamp-2 break-words">{previewText}</span>
      </blockquote>

      {sentTo !== null ? (
        <p role="status" className="py-4 text-center text-sm text-text-primary">
          {sentTo === '' ? t('forward.sentGeneric') : t('forward.sentTo', { name: sentTo })}
        </p>
      ) : targets.length === 0 ? (
        <p className="py-4 text-center text-sm text-text-muted">{t('forward.empty')}</p>
      ) : (
        <div role="radiogroup" aria-label={t('forward.pick')} className="flex flex-col">
          {targets.map((conversation) => {
            const inputId = `${groupId}-${conversation.id}`;
            return (
              <label
                key={conversation.id}
                htmlFor={inputId}
                className="flex min-h-tap cursor-pointer items-center gap-3 rounded-field px-2 py-1.5 hover:bg-surface-hover has-[:checked]:bg-accent-soft has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
              >
                <input
                  id={inputId}
                  type="radio"
                  name={groupId}
                  value={conversation.id}
                  checked={chosen === conversation.id}
                  onChange={() => setChosen(conversation.id)}
                  className="size-4 shrink-0 accent-accent"
                />
                <span className="ellipsis flex-1 text-sm font-medium text-text-primary">
                  {conversationLabel(conversation, t)}
                </span>
                {conversation.kind === 'group' && (
                  <span className="shrink-0 text-xs text-text-secondary">{t('forward.group')}</span>
                )}
              </label>
            );
          })}
        </div>
      )}

      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {text(error)}
        </p>
      )}
    </Sheet>
  );
}
