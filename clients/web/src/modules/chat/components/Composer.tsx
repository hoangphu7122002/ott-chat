import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { OTT_AI_HANDLE } from '@chat/contract/api/ai';
import type { MessageKindDto, SendMessageRequest } from '@chat/contract/api/message';
import { ACCEPTED_CONTENT_TYPES } from '@web/modules/chat/media/validateAttachment';
import type { AttachMediaError } from '@web/modules/chat/media/attachMedia';
import { attachMedia } from '@web/modules/chat/media/attachMedia';
import type { UploadProgress } from '@web/modules/chat/media/upload';
import { useAiStatus } from '@web/modules/chat/hooks/useAiStatus';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { applyComposerMention, detectComposerMentionQuery } from '@web/modules/chat/model/ai';
import { apiErrorText } from '@web/api';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';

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
  | { readonly status: 'error'; readonly fileName: string; readonly message: FailureText };

/**
 * Why a file would not attach. A `FailureText`: three of the four are this
 * client's own verdicts and are keys, and `upload-url` is whatever the server
 * answered — its words, quoted (see `apiErrorText`).
 */
function describeAttachError(error: AttachMediaError): FailureText {
  switch (error.step) {
    case 'validate':
      return error.error.reason === 'unsupported-type'
        ? { key: 'attach.unsupportedType' }
        : {
            key: 'attach.tooLarge',
            vars: { limit: Math.round(error.error.maxSizeBytes / (1024 * 1024)) },
          };
    case 'poster':
      return { key: 'attach.posterFailed' };
    case 'upload-url':
      return apiErrorText(error.error);
    case 'upload':
      return { key: 'attach.uploadFailed' };
  }
}

/**
 * The text area grows with the message and then scrolls, the way every
 * messenger does. `max-height` cannot do this on its own: a textarea keeps
 * whatever explicit height it was last given, so the height is reset to `auto`
 * before `scrollHeight` is read, or the box can only ever get taller.
 */
const COMPOSER_MAX_HEIGHT = 120; // px — roughly five lines at --leading-vn.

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
 *
 * **UI note (T5).** This renders as one rounded field (`--radius-field`) on the
 * panel surface, with the attach control inside it and the send button only
 * painted accent once there is something to send. It is a plain in-flow block
 * with `shrink-0` — never fixed or absolute — so the thread's scroll pane above
 * it keeps its own height and the composer cannot cover the newest message.
 */
export function Composer({ onSend, onTyping }: ComposerProps) {
  const { t, text } = useI18n();
  const [body, setBody] = useState('');
  const [caretIndex, setCaretIndex] = useState(0);
  const [attachment, setAttachment] = useState<AttachmentState>({ status: 'idle' });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const { conversationId } = routeApi.useParams();
  // Used only for the two release #6 media calls (getMediaUploadUrl below,
  // via attachMedia). Both are stateless in the mock (see chatService.mock.ts),
  // so this instance never needs to be the same one useSendMessage holds —
  // the message itself always goes through onSend, i.e. through that instance.
  const chatService = useChatService();
  const { status: aiStatus } = useAiStatus();
  const smartReplyEnabled = aiStatus?.smartReply.enabled ?? false;
  const mentionMatch = smartReplyEnabled ? detectComposerMentionQuery(body, caretIndex) : null;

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

  // Resize before paint, so a pasted paragraph never shows at one line first.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden';
  }, [body]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = body.trim();
    if (trimmed.length === 0) return;

    onSend({ kind: 'text', body: trimmed, clientMsgId: crypto.randomUUID() });
    setBody('');
    setCaretIndex(0);
  };

  const applyMention = () => {
    if (mentionMatch === null) return;
    const { nextBody, nextCaretIndex } = applyComposerMention(body, mentionMatch);
    setBody(nextBody);
    setCaretIndex(nextCaretIndex);
    requestAnimationFrame(() => {
      const el = textRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaretIndex, nextCaretIndex);
    });
  };

  // Enter sends, Shift+Enter makes a newline. `isComposing` guards an IME:
  // picking a Vietnamese candidate with Enter must not post the message.
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionMatch !== null && event.key === 'Tab' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      applyMention();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    formRef.current?.requestSubmit();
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
  const canSend = body.trim().length > 0;
  const percent =
    attachment.status === 'uploading' && attachment.progress
      ? Math.round((attachment.progress.loadedBytes / Math.max(attachment.progress.totalBytes, 1)) * 100)
      : null;

  return (
    <div
      className="shrink-0 border-t border-hairline bg-panel-bg"
      // The iPhone home indicator sits under the bar; without this the send
      // button's bottom third is not tappable in standalone mode.
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {attachment.status !== 'idle' && (
        <div className="px-pane-x pt-2">
          <div
            className={`flex items-center gap-2 rounded-panel px-3 py-2 text-xs ${
              attachment.status === 'error'
                ? 'bg-surface-hover text-danger'
                : 'bg-surface-hover text-text-secondary'
            }`}
          >
            {/* Paperclip, matching the attach button — this strip is that
                button's output, not an unrelated notice. */}
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="size-4 shrink-0 fill-none stroke-current stroke-2"
            >
              <path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l8-8a3.5 3.5 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7.5-7.5" />
            </svg>

            <span className="ellipsis text-text-primary">{attachment.fileName}</span>

            {attachment.status === 'uploading' && (
              <>
                {/* A real bar rather than a bare percentage: the upload is the
                    slow part of a media send and this is its only feedback. */}
                <span className="h-1 w-16 shrink-0 overflow-hidden rounded-pill bg-hairline">
                  <span
                    className="block h-full rounded-pill bg-accent transition-[width] duration-200"
                    style={{ width: percent === null ? '10%' : `${percent}%` }}
                  />
                </span>
                <span className="shrink-0 tabular-nums">
                  {percent === null ? t('composer.uploadStarting') : `${percent}%`}
                </span>
              </>
            )}

            {attachment.status === 'error' && (
              <>
                <span role="alert" className="text-danger">
                  {text(attachment.message)}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachment({ status: 'idle' })}
                  className="ml-auto shrink-0 rounded-pill px-2 py-1 font-medium text-text-secondary hover:bg-hairline hover:text-text-primary"
                >
                  {t('composer.dismiss')}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {mentionMatch !== null && (
        <div className="px-pane-x pt-2">
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={applyMention}
            className="tap-target flex w-full items-center justify-between gap-2 rounded-panel border border-hairline bg-surface-hover px-3 py-1.5 text-left text-xs hover:bg-accent-soft panes:min-h-8"
          >
            <span className="font-semibold text-accent">{OTT_AI_HANDLE}</span>
            <span className="truncate text-text-secondary">{t('ai.ask.suggestionHint')}</span>
          </button>
        </div>
      )}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="flex min-h-header items-end gap-2 px-pane-x py-2"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_CONTENT_TYPES.join(',')}
          onChange={handleAttach}
          className="hidden"
        />

        {/* One rounded field holding the attach control and the text. */}
        <div className="flex min-w-0 flex-1 items-end gap-1 rounded-field bg-surface-hover py-1 pr-2 pl-1">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            aria-label={t('composer.attach')}
            title={t('composer.attach')}
            className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-hairline hover:text-text-primary disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-none stroke-current stroke-2">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 11.5 12.5 20a5 5 0 0 1-7-7l8-8a3.5 3.5 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7.5-7.5"
              />
            </svg>
          </button>

          <textarea
            // The one thing this file gained in T21: a target for the thread's
            // "skip to the message box" link (`ConversationPage`). The composer
            // is the primary control on the screen and it is the *last* tab
            // stop on it; a skip link is how that is fixed without reordering
            // the DOM. Nothing else here changed.
            id="thread-composer"
            ref={textRef}
            rows={1}
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
              setCaretIndex(event.target.selectionStart ?? event.target.value.length);
              onTyping?.();
            }}
            onClick={(event) => {
              setCaretIndex(event.currentTarget.selectionStart ?? event.currentTarget.value.length);
            }}
            onKeyUp={(event) => {
              setCaretIndex(event.currentTarget.selectionStart ?? event.currentTarget.value.length);
            }}
            onSelect={(event) => {
              setCaretIndex(event.currentTarget.selectionStart ?? event.currentTarget.value.length);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t('composer.placeholder')}
            aria-label={t('composer.label')}
            className="max-h-[120px] min-w-0 flex-1 resize-none self-center bg-transparent py-2 text-sm leading-vn text-text-primary placeholder:text-text-muted focus:outline-none"
          />
        </div>

        {/* Accent only once there is something to send — until then it is a
            quiet glyph, not a grey slab competing with the field. */}
        <button
          type="submit"
          disabled={!canSend}
          aria-label={t('composer.send')}
          title={t('composer.send')}
          className={`tap-target flex shrink-0 items-center justify-center rounded-pill transition-colors ${
            canSend
              ? 'bg-accent text-accent-contrast hover:bg-accent-strong'
              : 'bg-transparent text-text-muted opacity-60'
          }`}
        >
          {/* Paper plane. `aria-label` above carries the name; the e2e suite
              and every screen reader read the button as "Send". */}
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-current">
            <path d="M3.4 20.4 21 12 3.4 3.6a.6.6 0 0 0-.85.72L4.6 10.6a.6.6 0 0 0 .48.42l8 1.1-8 1.1a.6.6 0 0 0-.48.42l-2.05 6.04a.6.6 0 0 0 .85.72Z" />
          </svg>
        </button>
      </form>
    </div>
  );
}
