import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import type { MessageKindDto, SendMessageRequest } from '@chat/contract/api/message';
import { ACCEPTED_CONTENT_TYPES } from '@web/modules/chat/media/validateAttachment';
import type { AttachMediaError } from '@web/modules/chat/media/attachMedia';
import { attachMedia } from '@web/modules/chat/media/attachMedia';
import type { UploadProgress } from '@web/modules/chat/media/upload';
import { useChatService } from '@web/modules/chat/hooks/useChatService';

export interface ComposerProps {
  onSend(request: SendMessageRequest): void;

  /**
   * Release #7, T6 — called on every keystroke (FR-3.5). **Not** debounced
   * here: the 3-second interval D-11 sets lives in `useTyping`, so there is
   * one place that knows the rule rather than one per caller, and the server
   * holds the same limit because the client is the part that can be edited.
   *
   * Optional so a `Composer` rendered anywhere without a socket — a test, a
   * future screen — needs no stub.
   */
  onTyping?(): void;
}

// Not passed as a prop: `ConversationPage` (out of this ticket's file scope)
// only ever renders `Composer` inside this route, and getting it this way —
// the same decoupling-from-the-router pattern `ConversationPage` itself already
// uses — means the two calls this ticket adds to `ChatService` never need a new
// prop threaded down from a file release #6 does not own.
const routeApi = getRouteApi('/c/$conversationId');

/** What the attach strip shows while a file is picked, uploading, or failed. */
type AttachmentState =
  | { readonly status: 'idle' }
  | { readonly status: 'uploading'; readonly fileName: string; readonly progress: UploadProgress | null }
  | { readonly status: 'error'; readonly fileName: string; readonly message: string };

function describeAttachError(error: AttachMediaError): string {
  switch (error.step) {
    case 'validate':
      return error.error.reason === 'unsupported-type'
        ? 'That file type is not supported.'
        : `Too large — the limit is ${Math.round(error.error.maxSizeBytes / (1024 * 1024))} MB.`;
    case 'poster':
      return 'Could not read that video to make a poster frame.';
    case 'upload-url':
      return error.error.message;
    case 'upload':
      return 'Upload failed — check your connection and try again.';
  }
}

/**
 * Generates `clientMsgId` here, before the request ever leaves the browser —
 * `requirements.md` UC step 2 — so the caller can draw the message ⏳ sending
 * immediately, ahead of any server round-trip. A media send keeps that: the
 * upload (potentially the slowest part) happens here, in `Composer`, and only
 * once it has a key does this call the same `onSend` a text message does —
 * so from `useSendMessage`'s point of view a media send looks exactly like a
 * text one, one round trip, not two.
 *
 * The optimistic feedback for the upload itself (ticket #45 §2 — "show real
 * progress") is the attach strip below the form, not the message bubble:
 * `MessageAttachment` only ever renders for a `status: 'sent'` message (it has
 * no `media` before that — see its own doc comment), so there is nowhere on a
 * `sending` bubble to put an upload progress bar without giving that message
 * a shape release #7 does not expect either. This is the "optimistic local
 * preview" ticket #45 leaves to this file's design.
 */
export function Composer({ onSend, onTyping }: ComposerProps) {
  const [body, setBody] = useState('');
  const [attachment, setAttachment] = useState<AttachmentState>({ status: 'idle' });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { conversationId } = routeApi.useParams();
  // Used only for the two release #6 media calls (getMediaUploadUrl below,
  // via attachMedia). Both are stateless in the mock (see chatService.mock.ts),
  // so this instance never needs to be the same one useSendMessage holds —
  // the message itself always goes through onSend, i.e. through that instance.
  const chatService = useChatService();

  // TanStack Router does not remount ConversationPage/Composer across a
  // `$conversationId` change — the same instance re-renders with new params.
  // An attach started in conversation A is otherwise still "in flight" (the
  // XHR keeps running) after the user switches to B, and its `.then` would
  // land on whichever `attachment` state slot happens to be current. `attemptId`
  // is bumped on every new attach *and* on every conversation switch, and every
  // state update below checks it first — so a stale attempt from a different
  // conversation (or a superseded attach in this same one) can never clobber
  // what the user is currently looking at. It still finishes and calls `onSend`
  // (captured at the time the attach started, so it correctly posts into the
  // conversation the file was attached from) — only the *UI feedback* for it is
  // dropped once it is no longer current.
  const attemptId = useRef(0);

  useEffect(() => {
    attemptId.current += 1;
    setAttachment({ status: 'idle' });
  }, [conversationId]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = body.trim();
    if (trimmed.length === 0) return;

    onSend({ kind: 'text', body: trimmed, clientMsgId: crypto.randomUUID() });
    setBody('');
  };

  const handleAttach = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset the input's value so picking the exact same file again still
    // fires a change event — the browser otherwise treats it as unchanged.
    event.target.value = '';
    if (!file) return;

    const thisAttempt = ++attemptId.current;
    setAttachment({ status: 'uploading', fileName: file.name, progress: null });

    void attachMedia(chatService, conversationId, file, (progress) => {
      if (attemptId.current !== thisAttempt) return;
      setAttachment({ status: 'uploading', fileName: file.name, progress });
    }).then((result) => {
      if (!result.ok) {
        if (attemptId.current === thisAttempt) {
          setAttachment({ status: 'error', fileName: file.name, message: describeAttachError(result.error) });
        }
        return;
      }

      if (attemptId.current === thisAttempt) setAttachment({ status: 'idle' });
      // onSend/conversationId here are still the ones from this render — a
      // media message correctly posts into the conversation it was attached
      // from, even if the user has since navigated elsewhere.
      const kind: MessageKindDto = result.kind;
      onSend({ kind, body: '', clientMsgId: crypto.randomUUID(), media: result.media });
    });
  };

  const uploading = attachment.status === 'uploading';

  return (
    <div className="border-t border-slate-200">
      {attachment.status !== 'idle' && (
        <div className="flex items-center gap-2 px-3 pt-2 text-xs text-slate-600">
          <span className="truncate">{attachment.fileName}</span>
          {attachment.status === 'uploading' &&
            (attachment.progress ? (
              <span>
                {Math.round(
                  (attachment.progress.loadedBytes / Math.max(attachment.progress.totalBytes, 1)) * 100,
                )}
                %
              </span>
            ) : (
              <span>starting…</span>
            ))}
          {attachment.status === 'error' && (
            <>
              <span role="alert" className="text-red-600">
                {attachment.message}
              </span>
              <button
                type="button"
                onClick={() => setAttachment({ status: 'idle' })}
                className="ml-auto text-slate-400 hover:text-slate-600"
              >
                Dismiss
              </button>
            </>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex gap-2 p-3">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_CONTENT_TYPES.join(',')}
          onChange={handleAttach}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          aria-label="Attach a file"
          title="Attach a file"
          className="rounded-md border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
        >
          📎
        </button>
        <input
          type="text"
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            onTyping?.();
          }}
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
    </div>
  );
}
