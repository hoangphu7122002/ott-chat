import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';
import { Suspense, lazy, useCallback } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { OTT_AI_HANDLE } from '@chat/contract/api/ai';
import type { MediaDto, MessageKindDto, SendMessageRequest } from '@chat/contract/api/message';
import { useAuthContext } from '@web/modules/auth';
import { ACCEPTED_CONTENT_TYPES, isVoiceOnlyType } from '@web/modules/chat/media/validateAttachment';
import { useHoldToRecord } from '@web/modules/chat/hooks/useHoldToRecord';
import type { AttachMediaError } from '@web/modules/chat/media/attachMedia';
import { attachMedia } from '@web/modules/chat/media/attachMedia';
import { browserDraftStorage, clearDraft, loadDraft, saveDraft } from '@web/modules/chat/model/draft';
import {
  canSendStaged,
  percentOf,
  readyAttachments,
  stagedReducer,
} from '@web/modules/chat/model/staged-attachments';
import { applyEdit, isUnchanged } from '@web/modules/chat/model/edit-message';
import {
  activeMentionQuery,
  filterCandidates,
  insertMention,
  picksFrom,
  resolveMentions,
} from '@web/modules/chat/model/mentions';
import type { MentionCandidate, PickedMention } from '@web/modules/chat/model/mentions';
import { useAiStatus } from '@web/modules/chat/hooks/useAiStatus';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { matchesAiMentionQuery, OTT_AI_PICKER_ID } from '@web/modules/chat/model/ai';
import { apiErrorText } from '@web/api';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { selectEditing, useEditStore } from '@web/stores/editStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import { selectReplyDraft, useReplyStore } from '@web/stores/replyStore';
import { CreatePollDialog } from './CreatePollDialog';
import { EditComposerBar } from './EditComposerBar';
import { MENTION_LISTBOX_ID, MentionPicker, mentionOptionId } from './MentionPicker';
import { ReplyComposerBar } from './ReplyComposerBar';
import type { VoiceCommands } from './VoiceRecorderPanel';

// FR-5.14: the recorder (reducer, microphone, upload, recording bar) is its own chunk, fetched on the
// first approach to the mic button, so none of it is in the thread's first paint.
const VoiceRecorderPanel = lazy(() =>
  import('./VoiceRecorderPanel').then((module) => ({ default: module.VoiceRecorderPanel })),
);
const preloadVoiceRecorder = (): void => {
  void import('./VoiceRecorderPanel');
};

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
  const { conversationId } = routeApi.useParams();
  // A draft per conversation, restored on open (`model/draft.ts`). Saved from
  // the change handler rather than an effect: an effect keyed on `body` would
  // run once after a conversation switch with the *previous* body and write it
  // under the new id.
  const [body, setBody] = useState(() => loadDraft(browserDraftStorage(), conversationId));
  // Files picked but not sent: each is uploaded on pick, shown as a chip, and
  // can be removed until Send (`model/staged-attachments.ts`).
  const [staged, dispatch] = useReducer(stagedReducer, []);
  const previews = useRef(new Map<string, string>());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // FR-5.7: what this conversation's draft is replying to, if anything.
  const replyToId = useReplyStore(selectReplyDraft(conversationId));
  const clearReply = useReplyStore((state) => state.clearReply);
  // Used only for the two release #6 media calls (getMediaUploadUrl below,
  // via attachMedia). Both are stateless in the mock (see chatService.mock.ts),
  // so this instance never needs to be the same one useSendMessage holds —
  // the message itself always goes through onSend, i.e. through that instance.
  const chatService = useChatService();
  const { status: aiStatus } = useAiStatus();
  const smartReplyEnabled = aiStatus?.smartReply.enabled ?? false;

  // --- @mentions (FR-5.13) -------------------------------------------------
  // Who the picker may offer: the open group's live members, from the list
  // `useReadReceipts` already fetched for the thread — no second request. A
  // direct conversation has nobody to pick, so it never opens the picker.
  const auth = useAuthContext();
  const selfId = auth.status === 'signedIn' ? auth.user.id : null;
  const isGroup = useConversationsStore(
    (state) => state.conversations.find((c) => c.id === conversationId)?.kind === 'group',
  );
  const members = useReadStateStore((state) => state.membersByConversation[conversationId]);
  const candidates = useMemo<readonly MentionCandidate[]>(
    () =>
      (members ?? []).flatMap((member) =>
        member.displayName === null || member.displayName.trim() === ''
          ? []
          : [{ userId: member.userId, displayName: member.displayName, avatarUrl: member.avatarUrl ?? null }],
      ),
    [members],
  );
  // The people picked from the list, not where their tokens are: the text keeps
  // changing under them, so the ranges are recomputed at send (`resolveMentions`).
  const [picked, setPicked] = useState<readonly PickedMention[]>([]);
  const [caret, setCaret] = useState(0);
  // The `@` the user pressed Escape on — the picker stays shut for that one until they start another.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pendingCaret = useRef<number | null>(null);

  // --- edit (FR-5.12) --------------------------------------------------------
  const editingId = useEditStore(selectEditing(conversationId));
  const clearEdit = useEditStore((state) => state.clearEdit);
  const editing = useMessagesStore((state) => {
    if (editingId === undefined) return undefined;
    const found = state.byConversation[conversationId]?.messages.find(
      (message) => message.status === 'sent' && message.id === editingId,
    );
    return found?.status === 'sent' ? found : undefined;
  });
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<FailureText | null>(null);
  // What was in the box when the edit began, put back when it ends: an edit must not eat a half-typed message.
  const draftBeforeEdit = useRef('');
  const bodyRef = useRef('');

  // TanStack Router does not remount ConversationPage/Composer across a
  // `$conversationId` change — the same instance re-renders with new params.
  // So the text box swaps to that conversation's draft and the chips are
  // dropped. An upload still running for the old conversation finishes into a
  // list that no longer holds its id, and the reducer ignores it.
  useEffect(() => {
    setBody(loadDraft(browserDraftStorage(), conversationId));
    dispatch({ type: 'clear' });
    setPicked([]);
    setDismissedAt(null);
    setEditError(null);
  }, [conversationId]);

  bodyRef.current = body;

  // Opening the edit composer: remember what was in the box, then load the message —
  // text and the people already mentioned in it, so an edit that leaves a `@name` alone keeps it.
  const editingMessageId = editing?.id;
  useEffect(() => {
    if (editing === undefined) return;
    draftBeforeEdit.current = bodyRef.current;
    setBody(editing.body);
    setPicked(picksFrom(editing.body, editing.mentions));
    setDismissedAt(null);
    setEditError(null);
    // Only when the target message changes — not on every edit-driven update of it.
  }, [editingMessageId]);

  // An edit pointing at a message this client no longer holds (the thread was reset) is dropped.
  useEffect(() => {
    if (editingId !== undefined && editing === undefined) clearEdit(conversationId);
  }, [clearEdit, conversationId, editing, editingId]);

  // After a pick the caret goes just past the inserted name, once the new text is in the box.
  useLayoutEffect(() => {
    const at = pendingCaret.current;
    const el = textRef.current;
    if (at === null || !el) return;
    el.setSelectionRange(at, at);
    pendingCaret.current = null;
  }, [body]);

  // Object URLs for image thumbnails live exactly as long as their chip.
  useEffect(() => {
    for (const [id, url] of previews.current) {
      if (!staged.some((item) => item.id === id)) {
        URL.revokeObjectURL(url);
        previews.current.delete(id);
      }
    }
  }, [staged]);
  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  // Resize before paint, so a pasted paragraph never shows at one line first.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden';
  }, [body]);

  // --- voice message (FR-5.14) ---------------------------------------------------
  // `voice` is "the recording bar is open"; its `token` makes each tap a fresh take.
  const [pollOpen, setPollOpen] = useState(false);
  const [voice, setVoice] = useState<{ readonly token: number } | null>(null);
  // What the live region says once the bar has closed ("Voice message sent", "Recording cancelled").
  const [voiceNotice, setVoiceNotice] = useState('');
  const voiceCommands = useRef<VoiceCommands | null>(null);
  // A release or a slide that arrived before the lazy bar had mounted: applied as soon as it is ready.
  const pendingVoiceAction = useRef<'send' | 'cancel' | null>(null);
  const micRef = useRef<HTMLButtonElement>(null);
  const restoreMicFocus = useRef(false);

  const openVoice = () => {
    pendingVoiceAction.current = null;
    setVoiceNotice('');
    setVoice((current) => current ?? { token: Date.now() });
  };
  const runVoice = (action: 'send' | 'cancel') => {
    const commands = voiceCommands.current;
    if (commands === null) pendingVoiceAction.current = action;
    else commands[action]();
  };
  const onVoiceReady = useCallback((commands: VoiceCommands) => {
    voiceCommands.current = commands;
    const pending = pendingVoiceAction.current;
    pendingVoiceAction.current = null;
    if (pending === 'cancel') commands.cancel();
  }, []);
  const closeVoice = useCallback((announcement: string | null) => {
    voiceCommands.current = null;
    restoreMicFocus.current = true;
    setVoiceNotice(announcement ?? '');
    setVoice(null);
  }, []);
  const deliverVoice = (media: MediaDto) => {
    // The same `onSend` a text message uses: a voice message is the `media` block with an empty body.
    onSend({
      kind: 'audio',
      body: '',
      clientMsgId: crypto.randomUUID(),
      media,
      ...(replyToId === undefined ? {} : { replyToMessageId: replyToId }),
    });
    clearReply(conversationId);
  };
  const { bind: micBind, hold: micHold } = useHoldToRecord({
    onPreload: preloadVoiceRecorder,
    onTap: openVoice,
    onHoldStart: openVoice,
    onRelease: () => runVoice('send'),
    onCancel: () => runVoice('cancel'),
    // Slid up: the take just carries on, hands-free. Nothing to do but stop treating the finger as the control.
    onLock: () => undefined,
  });
  // A thread switch under the composer drops the take (the bar's unmount releases the microphone).
  useEffect(() => {
    setVoice(null);
    setVoiceNotice('');
    voiceCommands.current = null;
  }, [conversationId]);
  useEffect(() => {
    if (voice === null && restoreMicFocus.current) {
      restoreMicFocus.current = false;
      micRef.current?.focus();
    }
  }, [voice]);

  const trimmedBody = body.trim();
  const editMode = editing !== undefined;
  const canSend = editMode
    ? trimmedBody.length > 0 && !saving
    : canSendStaged(staged, trimmedBody.length > 0);
  const uploading = staged.some((item) => item.status === 'uploading');
  // The mic stands beside the send button while there is nothing to send and no edit is open.
  const micVisible = !editMode && trimmedBody.length === 0 && staged.length === 0;

  // The picker is open when completing `@`: group members (FR-5.13) plus `@ottAI` when enabled
  // outside edit mode (FR-10.4, D-156), so direct and group threads share one ARIA listbox.
  const offerAiMention = smartReplyEnabled && !editMode;
  const query = isGroup || offerAiMention ? activeMentionQuery(body, caret) : null;
  const openQuery = query !== null && dismissedAt !== query.start ? query : null;
  const memberOptions =
    openQuery !== null && isGroup ? filterCandidates(candidates, openQuery.query, selfId) : [];
  const aiOption: readonly MentionCandidate[] =
    openQuery !== null && offerAiMention && matchesAiMentionQuery(openQuery.query)
      ? [{ userId: OTT_AI_PICKER_ID, displayName: OTT_AI_HANDLE.slice(1) }]
      : [];
  const options = [...memberOptions, ...aiOption];
  const pickerOpen = openQuery !== null && options.length > 0;
  const active = options.find((option) => option.userId === activeId) ?? options[0];

  const pickMention = (candidate: MentionCandidate) => {
    if (query === null) return;
    const inserted = insertMention(body, caret, query, candidate);
    setBody(inserted.text);
    setCaret(inserted.caret);
    // `@ottAI` triggers the assistant client-side after send; never record a synthetic user mention.
    if (candidate.userId !== OTT_AI_PICKER_ID) {
      setPicked((current) => [...current, inserted.picked]);
    }
    setActiveId(null);
    // The query runs on past a space (names have them), so the finished `@Name ` would still look
    // like a half-typed one and keep the list open — close it for this `@`.
    setDismissedAt(query.start);
    pendingCaret.current = inserted.caret;
    if (!editMode) saveDraft(browserDraftStorage(), conversationId, inserted.text);
    textRef.current?.focus();
  };

  /** Ends an edit — saved or cancelled — and gives the box back what was in it before. */
  const finishEdit = () => {
    clearEdit(conversationId);
    setBody(draftBeforeEdit.current);
    setPicked([]);
    setEditError(null);
  };

  const saveEdit = async () => {
    if (editing === undefined || trimmedBody.length === 0 || saving) return;
    if (isUnchanged(editing.body, trimmedBody)) {
      finishEdit();
      return;
    }
    setSaving(true);
    setEditError(null);
    const mentions = isGroup ? resolveMentions(trimmedBody, picked) : [];
    const result = await chatService.editMessage(conversationId, editing.id, {
      body: trimmedBody,
      ...(mentions.length > 0 ? { mentions } : {}),
    });
    setSaving(false);
    if (!result.ok) {
      setEditError(apiErrorText(result.error));
      return;
    }
    // The answer is the message as every other client now sees it, laid over what is held.
    mergeMessages(conversationId, [applyEdit(editing, result.value)]);
    // The list row quotes the newest message, so it may be this one.
    void chatService.listConversations().then((list) => {
      if (list.ok) useConversationsStore.getState().setConversations(list.value);
    });
    finishEdit();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSend) return;
    if (editMode) {
      void saveEdit();
      return;
    }

    // Files first, then the words: the send queue keeps this order, so the
    // thread reads the way the composer looked. FR-5.7: a reply quotes one
    // message, so only the first message of this send carries it.
    let replyTo: { replyToMessageId: string } | Record<string, never> =
      replyToId === undefined ? {} : { replyToMessageId: replyToId };
    for (const attachment of readyAttachments(staged)) {
      const kind: MessageKindDto = attachment.kind;
      onSend({ kind, body: '', clientMsgId: crypto.randomUUID(), media: attachment.media, ...replyTo });
      replyTo = {};
    }
    if (trimmedBody.length > 0) {
      // Ranges are computed against the trimmed text — exactly the string that is sent.
      const mentions = isGroup ? resolveMentions(trimmedBody, picked) : [];
      onSend({
        kind: 'text',
        body: trimmedBody,
        clientMsgId: crypto.randomUUID(),
        ...replyTo,
        ...(mentions.length > 0 ? { mentions } : {}),
      });
    }

    setBody('');
    setPicked([]);
    clearDraft(browserDraftStorage(), conversationId);
    dispatch({ type: 'clear' });
    clearReply(conversationId);
  };

  // Enter sends, Shift+Enter makes a newline. `isComposing` guards an IME:
  // picking a Vietnamese candidate with Enter must not post the message.
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // FR-5.13 & FR-10.4: while the picker is open it owns arrows, Enter, Tab and Escape —
    // the textarea keeps focus, and these keys steer the list (listbox popup pattern).
    if (pickerOpen && active !== undefined && !event.nativeEvent.isComposing) {
      const index = options.indexOf(active);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActiveId(options[(index + step + options.length) % options.length]?.userId ?? null);
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        pickMention(active);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (query !== null) setDismissedAt(query.start);
        return;
      }
    }
    // FR-5.12: Escape leaves the edit and puts back what was in the box.
    if (event.key === 'Escape' && editMode) {
      event.preventDefault();
      finishEdit();
      return;
    }
    // FR-5.7: Escape drops the reply but keeps what has been typed.
    if (event.key === 'Escape' && replyToId !== undefined) {
      event.preventDefault();
      clearReply(conversationId);
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    formRef.current?.requestSubmit();
  };

  const handleAttach = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // Reset the input's value so picking the exact same file again still
    // fires a change event — the browser otherwise treats it as unchanged.
    event.target.value = '';

    for (const file of files) {
      const id = crypto.randomUUID();
      if (isVoiceOnlyType(file.type)) {
        // Audio files are the recorder's alone (they need a length and waveform); refuse like any unsupported type.
        dispatch({ type: 'add', id, fileName: file.name });
        dispatch({ type: 'failed', id, message: { key: 'attach.unsupportedType' } });
        continue;
      }
      if (file.type.startsWith('image/')) previews.current.set(id, URL.createObjectURL(file));
      dispatch({ type: 'add', id, fileName: file.name });

      void attachMedia(chatService, conversationId, file, (progress) => {
        dispatch({ type: 'progress', id, percent: percentOf(progress.loadedBytes, progress.totalBytes) });
      }).then((result) => {
        if (result.ok) dispatch({ type: 'ready', id, media: result.media, kind: result.kind });
        else dispatch({ type: 'failed', id, message: describeAttachError(result.error) });
      });
    }
  };

  return (
    <div
      // The iPhone home indicator sits under the bar; without the inset the send
      // button's bottom third is not tappable in standalone mode. While the keyboard
      // is up (`data-keyboard`, useVisualViewportHeight) it covers that strip, so the
      // inset would only be a gap above the keys.
      className="relative shrink-0 border-t border-hairline bg-panel-bg pb-[env(safe-area-inset-bottom,0px)] [html[data-keyboard]_&]:pb-0"
    >
      {pickerOpen && (
        <MentionPicker
          candidates={options}
          activeId={active?.userId ?? null}
          onPick={pickMention}
          onHover={setActiveId}
        />
      )}

      {editMode && <EditComposerBar original={editing.body} onCancel={finishEdit} />}
      {editMode && editError !== null && (
        <p role="alert" className="px-pane-x pt-1 text-xs text-danger">
          {text(editError)}
        </p>
      )}

      {!editMode && replyToId !== undefined && (
        <ReplyComposerBar
          conversationId={conversationId}
          messageId={replyToId}
          onCancel={() => clearReply(conversationId)}
        />
      )}

      {staged.length > 0 && (
        <ul aria-label={t('composer.attachments')} className="flex flex-wrap gap-2 px-pane-x pt-2">
          {staged.map((item) => {
            const preview = previews.current.get(item.id);
            const name = item.fileName;
            return (
              <li
                key={item.id}
                className={`flex max-w-full min-w-0 items-center gap-2 rounded-panel bg-surface-hover py-1 pr-1 pl-1 text-xs ${
                  item.status === 'error' ? 'text-danger' : 'text-text-secondary'
                }`}
              >
                {preview === undefined ? (
                  // Paperclip, matching the attach button — a chip is that
                  // button's output, not an unrelated notice.
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-field bg-hairline"
                  >
                    <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2">
                      <path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l8-8a3.5 3.5 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7.5-7.5" />
                    </svg>
                  </span>
                ) : (
                  <img src={preview} alt="" className="size-10 shrink-0 rounded-field object-cover" />
                )}

                <div className="max-w-48 min-w-0">
                  <span className="ellipsis block text-text-primary">{name}</span>
                  {item.status === 'uploading' && (
                    <div className="mt-1 flex items-center gap-2">
                      {/* A real bar rather than a bare percentage: the upload is
                          the slow part of a media send and this is its feedback. */}
                      <span
                        role="progressbar"
                        aria-label={t('composer.uploadingAttachment', { name })}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        {...(item.percent !== null && { 'aria-valuenow': item.percent })}
                        className="h-1 w-16 shrink-0 overflow-hidden rounded-pill bg-hairline"
                      >
                        <span
                          className="block h-full rounded-pill bg-accent transition-[width] duration-200"
                          style={{ width: item.percent === null ? '10%' : `${item.percent}%` }}
                        />
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {item.percent === null ? t('composer.uploadStarting') : `${item.percent}%`}
                      </span>
                    </div>
                  )}
                  {item.status === 'error' && (
                    <span role="alert" className="block text-danger">
                      {text(item.message)}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => dispatch({ type: 'remove', id: item.id })}
                  aria-label={t('composer.removeAttachment', { name })}
                  title={t('composer.removeAttachment', { name })}
                  className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-hairline hover:text-text-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
                >
                  <svg
                    viewBox="0 0 20 20"
                    aria-hidden="true"
                    className="size-4 fill-none stroke-current stroke-2"
                  >
                    <path strokeLinecap="round" d="M5 5l10 10M15 5 5 15" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {voice !== null && (
        <Suspense fallback={<div aria-busy="true" className="min-h-header" />}>
          <VoiceRecorderPanel
            key={voice.token}
            conversationId={conversationId}
            onDeliver={deliverVoice}
            onClose={closeVoice}
            onReady={onVoiceReady}
            hold={micHold}
          />
        </Suspense>
      )}
      {/* Polite, outside the bar so it outlives it: "Voice message sent" is said after the bar is gone. */}
      <p role="status" aria-live="polite" className="sr-only">
        {voiceNotice}
      </p>

      {pollOpen && <CreatePollDialog onCreate={onSend} onClose={() => setPollOpen(false)} />}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className={`${voice === null ? 'flex' : 'hidden'} min-h-header items-end gap-2 px-pane-x py-2`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_CONTENT_TYPES.join(',')}
          onChange={handleAttach}
          multiple
          className="hidden"
        />

        {/* One rounded field holding the attach control and the text. */}
        <div className="flex min-w-0 flex-1 items-end gap-1 rounded-field bg-surface-hover py-1 pr-2 pl-1">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            // An edit changes words only: a file is a new message, not part of one.
            disabled={editMode}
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

          <button
            type="button"
            onClick={() => setPollOpen(true)}
            // A poll is a new message, not part of an edit.
            disabled={editMode}
            aria-label={t('composer.poll')}
            title={t('composer.poll')}
            className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-hairline hover:text-text-primary disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-none stroke-current stroke-2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 20V10M12 20V4M19 20v-7" />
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
              const value = event.target.value;
              const at = event.target.selectionStart;
              setBody(value);
              setCaret(at);
              // A new `@` re-opens the picker; closing it for good needs the caret to leave the `@` entirely.
              if (activeMentionQuery(value, at) === null) setDismissedAt(null);
              // The edit's text is not a draft: saving it here would overwrite the real one.
              if (!editMode) saveDraft(browserDraftStorage(), conversationId, value);
              onTyping?.();
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onKeyDown={handleKeyDown}
            // The picker is a listbox the text box drives and never leaves (see MentionPicker).
            aria-autocomplete={isGroup || offerAiMention ? 'list' : undefined}
            aria-controls={pickerOpen ? MENTION_LISTBOX_ID : undefined}
            aria-activedescendant={
              pickerOpen && active !== undefined ? mentionOptionId(active.userId) : undefined
            }
            placeholder={t('composer.placeholder')}
            aria-label={t('composer.label')}
            className="max-h-[120px] min-h-tap min-w-0 flex-1 scroll-my-3 resize-none self-center bg-transparent py-2.5 text-sm leading-vn text-text-primary placeholder:text-text-muted focus:outline-none"
          />
        </div>

        {micVisible && (
          <button
            ref={micRef}
            type="button"
            {...micBind}
            aria-label={t('voice.mic')}
            title={t('voice.mic')}
            // `touch-none`: a held thumb must not turn into a scroll before the gesture reads it.
            className="tap-target flex shrink-0 touch-none items-center justify-center rounded-pill text-text-secondary select-none hover:bg-surface-hover hover:text-text-primary"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-none stroke-current stroke-2">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"
              />
            </svg>
          </button>
        )}

        {/* Accent only once there is something to send — until then it is a
            quiet glyph, not a grey slab competing with the field. */}
        <button
          type="submit"
          disabled={!canSend}
          aria-busy={uploading || saving}
          aria-label={editMode ? t('edit.save') : t('composer.send')}
          title={editMode ? t('edit.save') : t('composer.send')}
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
