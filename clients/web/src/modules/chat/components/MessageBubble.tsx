import type { ChatMessage } from '@web/modules/chat/model/types';
import { senderName } from '@web/modules/chat/model/sender';
import { useReadStateStore } from '@web/stores/readStateStore';
import { MessageAttachment } from './MessageAttachment';
import { MessageFooter } from './MessageFooter';

export interface MessageBubbleProps {
  readonly message: ChatMessage;
  /** Whether this bubble is the signed-in user's own message (right-aligned, ⏳ while sending). */
  readonly isMine: boolean;
  /** Set only for a `sending` message this hook already knows failed — lets the composer offer a retry with the same clientMsgId (FR-3.8). */
  readonly failed?: boolean;
  /** Why the send failed — the server's own words when it refused the message (FR-7.2). */
  readonly failedReason?: string;
  /** Absent when retrying cannot help, e.g. the server refused the content. */
  readonly onRetry?: () => void;
}

/**
 * Releases #6 and #7 both change what a message looks like — attachments for
 * one, reactions and read state for the other. Rather than have both edit this
 * file, it mounts two components that render nothing today and that each
 * release owns outright: `MessageAttachment` (#6) above the text,
 * `MessageFooter` (#7) below it. Neither release opens this file.
 */
export function MessageBubble({
  message,
  isMine,
  failed = false,
  failedReason,
  onRetry,
}: MessageBubbleProps) {
  return (
    <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-xs rounded-lg px-3 py-2 text-sm ${
          isMine ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-900'
        }`}
      >
        {!isMine && <SenderName conversationId={message.conversationId} senderId={message.senderId} />}
        <MessageAttachment message={message} isMine={isMine} />
        {/*
          FR-5.6: a retracted message "disappears for everyone, **leaving a
          retracted marker**". The marker is the requirement, not a nicety —
          the row keeps its `seq` precisely so history has no hole, and
          rendering nothing would put the hole back in the one place it was
          being avoided.

          The server already sends `body: ''` for a retracted message, so this
          is not what hides the text; it is what stops an empty bubble being
          the only thing the reader gets.
        */}
        {message.status === 'sent' && message.retractedAt !== undefined ? (
          <p className="italic opacity-60">Message retracted</p>
        ) : (
          <p>{message.body}</p>
        )}
        <p className={`mt-1 text-xs ${isMine ? 'text-slate-300' : 'text-slate-500'}`}>
          {message.status === 'sending'
            ? failed
              ? (failedReason ?? 'Failed to send')
              : 'Sending…'
            : `#${message.seq}`}
        </p>
        {failed && onRetry && (
          <button type="button" onClick={onRetry} className="mt-1 text-xs font-medium underline">
            Retry
          </button>
        )}
        <MessageFooter message={message} isMine={isMine} />
      </div>
    </div>
  );
}

/**
 * Who sent it (FR-1.3: "the new name appears in every conversation"). Reads
 * the members `useReadReceipts` already loads, from the same store the footer
 * reads, so naming a bubble costs no request of its own.
 */
function SenderName({ conversationId, senderId }: { conversationId: string; senderId: string }) {
  const name = useReadStateStore((state) =>
    senderName(state.membersByConversation[conversationId] ?? [], senderId),
  );
  if (name === null) return null;
  return <p className="mb-0.5 text-xs font-semibold text-slate-600">{name}</p>;
}
