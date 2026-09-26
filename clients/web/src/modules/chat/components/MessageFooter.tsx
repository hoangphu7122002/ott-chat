import { useCallback, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { removeMyReaction, setMyReaction } from '@web/modules/chat/model/reactions';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useChatService } from '@web/modules/chat/hooks/useChatService';

export interface MessageFooterProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * The code → emoji character a tap renders as. The **one** lookup table for
 * that decision (done-when's last "decided against": the client never stores
 * the character as a source of truth — the server only ever sees `code`, and
 * FR-6.5 counts by `code`). Redesigning this row is a rendering change, never
 * a migration.
 *
 * The code list itself is open and lives in the domain (D-105); this is a
 * client-side choice of which of those codes get a quick-tap button, not a
 * mirror of the domain's list.
 */
const REACTION_EMOJI: Readonly<Record<string, string>> = {
  like: '👍',
  heart: '❤️',
  haha: '😂',
  wow: '😮',
  sad: '😢',
  angry: '😡',
};

const TAP_CODES = Object.keys(REACTION_EMOJI);

/**
 * The row under a message: reactions, and how far the other side has read —
 * **release #7 owns this file**.
 *
 * `MessageBubble` already mounts it; see `MessageAttachment` for why both
 * extension points exist before either release needed them. Read state is
 * not built here yet (T4) — this file only owns reactions (FR-5.5).
 *
 * **Optimistic, then let the frame reconcile.** A tap updates
 * `messagesStore` immediately, through `mergeMessages` → `merge()` — the same
 * path a `ReactionFrame` takes when it arrives back ~2.2s later
 * (`useChatSocket`'s `onFrame`, `model/reactions.ts`'s `reactionPatch`) —
 * rather than waiting on either the HTTP response or the frame to show
 * anything. If the HTTP call comes back rejected, the optimistic reaction is
 * rolled back to what it was before the tap (done-when: "server từ chối thì
 * nó biến mất").
 */
export function MessageFooter({ message }: MessageFooterProps) {
  const auth = useAuthContext();
  const chatService = useChatService();
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const [pending, setPending] = useState(false);

  const tap = useCallback(
    (code: string) => {
      if (message.status !== 'sent' || auth.status !== 'signedIn' || pending) return;

      const before = message.reactions ?? [];
      const wasMine = before.some((reaction) => reaction.mine && reaction.code === code);
      const after = wasMine ? removeMyReaction(before) : setMyReaction(before, code);

      mergeMessages(message.conversationId, [{ ...message, reactions: after }]);
      setPending(true);

      const call = wasMine
        ? chatService.removeReaction(message.conversationId, message.id)
        : chatService.setReaction(message.conversationId, message.id, code);

      void call.then((result) => {
        setPending(false);
        if (!result.ok) {
          // Rejected: the optimistic reaction disappears again — put back
          // exactly what was there before the tap rather than guessing at
          // the server's actual state.
          mergeMessages(message.conversationId, [{ ...message, reactions: before }]);
        }
      });
    },
    [auth.status, chatService, mergeMessages, message, pending],
  );

  if (message.status !== 'sent') return null;

  const reactions = message.reactions ?? [];

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {reactions.map((reaction) => (
        <span
          key={reaction.code}
          className={`rounded-full px-1.5 py-0.5 text-xs ${
            reaction.mine ? 'bg-slate-700 text-white' : 'bg-slate-200 text-slate-700'
          }`}
        >
          {REACTION_EMOJI[reaction.code] ?? reaction.code} {reaction.count}
        </span>
      ))}
      {TAP_CODES.map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => tap(code)}
          aria-label={`react ${code}`}
          className="text-xs leading-none opacity-50 hover:opacity-100"
        >
          {REACTION_EMOJI[code]}
        </button>
      ))}
    </div>
  );
}
