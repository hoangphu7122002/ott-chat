import type { ChatMessage } from '@web/modules/chat/model/types';

export interface MessageBubbleProps {
  readonly message: ChatMessage;
  /** Whether this bubble is the signed-in user's own message (right-aligned, ⏳ while sending). */
  readonly isMine: boolean;
  /** Set only for a `sending` message this hook already knows failed — lets the composer offer a retry with the same clientMsgId (FR-3.8). */
  readonly failed?: boolean;
  readonly onRetry?: () => void;
}

export function MessageBubble({ message, isMine, failed = false, onRetry }: MessageBubbleProps) {
  return (
    <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-xs rounded-lg px-3 py-2 text-sm ${
          isMine ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-900'
        }`}
      >
        <p>{message.body}</p>
        <p className={`mt-1 text-xs ${isMine ? 'text-slate-300' : 'text-slate-500'}`}>
          {message.status === 'sending' ? (failed ? 'Failed to send' : 'Sending…') : `#${message.seq}`}
        </p>
        {failed && onRetry && (
          <button type="button" onClick={onRetry} className="mt-1 text-xs font-medium underline">
            Retry
          </button>
        )}
      </div>
    </div>
  );
}
