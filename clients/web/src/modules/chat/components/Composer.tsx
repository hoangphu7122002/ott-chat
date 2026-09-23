import { useState } from 'react';
import type { FormEvent } from 'react';
import type { SendMessageRequest } from '@chat/contract/api/message';

export interface ComposerProps {
  onSend(request: SendMessageRequest): void;
}

/**
 * Generates `clientMsgId` here, before the request ever leaves the browser —
 * `requirements.md` UC step 2 — so the caller can draw the message ⏳ sending
 * immediately, ahead of any server round-trip.
 */
export function Composer({ onSend }: ComposerProps) {
  const [body, setBody] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = body.trim();
    if (trimmed.length === 0) return;

    onSend({ kind: 'text', body: trimmed, clientMsgId: crypto.randomUUID() });
    setBody('');
  };

  return (
    <form onSubmit={handleSubmit} className="flex gap-2 border-t border-slate-200 p-3">
      <input
        type="text"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Message"
        className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={body.trim().length === 0}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        Send
      </button>
    </form>
  );
}
