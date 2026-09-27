import { useCallback, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { removeMyReaction, setMyReaction } from '@web/modules/chat/model/reactions';
import { canRetract } from '@web/modules/chat/model/retraction';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { ReadIndicator } from './ReadIndicator';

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
 * T4 added the read receipt: `ReadIndicator` sits at the end of this row.
 * Read state itself is deliberately *not* on the message — it is one row
 * per member per conversation that moves, not a field that would have to be
 * rewritten on every message in the pane each time someone scrolls (FR-9.2).
 *
 * **Optimistic, then let the frame reconcile.** A tap updates
 * `messagesStore` immediately, through `mergeMessages` → `merge()` — the same
 * path a `ReactionFrame` takes when it arrives back ~2.2s later
 * (`useChatSocket`'s `onFrame`, `model/reactions.ts`'s `reactionPatch`) —
 * rather than waiting on either the HTTP response or the frame to show
 * anything. If the HTTP call comes back rejected, this tap's own effect is
 * undone (done-when: "server từ chối thì nó biến mất") — but against
 * whatever the store holds *when the rejection arrives*, not a snapshot from
 * before the tap: a `ReactionFrame` for this same message (someone else's
 * reaction, or this one's own echo) can land in the gap between the
 * optimistic write and the HTTP response settling, and restoring a stale
 * snapshot would silently erase it.
 */
export function MessageFooter({ message, isMine }: MessageFooterProps) {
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
        if (result.ok) return;

        // Rejected: undo only *this tap's own* effect, re-derived against the
        // store's current reactions for this message — never the `before`
        // snapshot, which an interleaved ReactionFrame may have already made
        // stale (see this function's doc comment).
        const liveMessages =
          useMessagesStore.getState().byConversation[message.conversationId]?.messages ?? [];
        const live = liveMessages.find(
          (candidate): candidate is SentMessage => candidate.status === 'sent' && candidate.id === message.id,
        );
        if (!live) return;

        const reverted = wasMine
          ? setMyReaction(live.reactions ?? [], code)
          : removeMyReaction(live.reactions ?? []);
        mergeMessages(message.conversationId, [{ ...live, reactions: reverted }]);
      });
    },
    [auth.status, chatService, mergeMessages, message, pending],
  );

  const [retracting, setRetracting] = useState(false);
  const [retractError, setRetractError] = useState<string | null>(null);

  // FR-5.6, UC-09. Not optimistic: the marker replaces the text, and showing
  // it before the server agrees would hide a message that may still be there.
  const retract = useCallback(() => {
    if (!canRetract(message, isMine) || retracting) return;
    setRetracting(true);
    setRetractError(null);
    void chatService.retractMessage(message.conversationId, message.id).then((result) => {
      setRetracting(false);
      if (!result.ok) {
        setRetractError(result.error.message);
        return;
      }
      mergeMessages(message.conversationId, [{ ...message, ...result.value, status: 'sent' }]);
    });
  }, [chatService, isMine, mergeMessages, message, retracting]);

  if (message.status !== 'sent') return null;

  const reactions = message.reactions ?? [];
  const retracted = message.retractedAt !== undefined;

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
      {!retracted &&
        TAP_CODES.map((code) => (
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
      {canRetract(message, isMine) && (
        <button
          type="button"
          onClick={retract}
          disabled={retracting}
          aria-label="retract message"
          className="text-xs leading-none underline opacity-50 hover:opacity-100"
        >
          Retract
        </button>
      )}
      {retractError !== null && <span className="text-xs text-red-400">{retractError}</span>}
      <ReadIndicator message={message} isMine={isMine} />
    </div>
  );
}
