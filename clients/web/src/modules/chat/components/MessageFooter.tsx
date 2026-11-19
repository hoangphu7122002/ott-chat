import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useAuthContext } from '@web/modules/auth';
import type { ReactionSummaryDto } from '@chat/contract/api/message';
import type { ReactionRequest } from '@web/modules/chat/model/reactionIntent';
import { canEdit } from '@web/modules/chat/model/edit-message';
import { canRetract } from '@web/modules/chat/model/retraction';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useEditStore } from '@web/stores/editStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useAiAssistant } from '@web/modules/chat/hooks/useAiAssistant';
import { useMessageTranslation } from '@web/modules/chat/hooks/useMessageTranslation';
import { requestSync } from '@web/modules/chat/hooks/useSync';
import { canAskAi, canTranslateMessage, defaultTargetLang } from '@web/modules/chat/model/ai';
import type { ChatService } from '@web/modules/chat/services';
import { useI18n } from '@web/shared/i18n';
import { ReplyAction, ReplyIcon, startReply } from './ReplyAction';
import { canReplyTo } from '@web/modules/chat/model/reply-quote';
import { MessageActions } from './MessageActions';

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
  /* `haha` is what FR-6.5 calls this one, and what the domain's vocabulary
     carries (`reaction-code.ts`). T4 kept a second `laugh` entry beside it as a
     rendering fallback, because the domain disagreed with the requirement;
     main settled that the other way (`6b46018`) and its migration renamed every
     row already written, so no summary can arrive carrying the old spelling. */
  haha: '😂',
  wow: '😮',
  sad: '😢',
  angry: '😡',
};

/** The six the picker offers — unchanged; `REACTION_EMOJI` may render more. */
const TAP_CODES = ['like', 'heart', 'haha', 'wow', 'sad', 'angry'] as const;

/** How long a press has to last before it counts as "open the picker" rather than a tap. */
const LONG_PRESS_MS = 400;

/** The gap the popover keeps from the bubble, matching `mb-2`/`mt-2`. */
const POPOVER_GAP_PX = 8;
/** `--spacing-header`. The thread header is what a popover placed above would hit. */
const HEADER_PX = 60;

/**
 * One reaction pill: the emoji and its count, tucked against the bubble.
 *
 * Out of the tab order for the same reason the picker trigger is (EVAL D12): a
 * pill per reaction per message is again O(messages) tab stops. Nothing is lost
 * - the picker toggles the caller's own reaction off exactly as tapping the pill
 * does (`tap` checks `wasMine`), and up/down then Enter is the route to it.
 *
 * It *pops* (220ms scale, `--animate-pop`) when its count or its "mine" state
 * changes after it first appeared - not when a thread of fifty reactions is
 * merely opened. Reduced motion zeroes the animation.
 *
 * The pill draws at ~24px, because the T4 zero-height wrapper is what keeps an
 * un-reacted message free of layout; the 44px target is a `::before` overlay,
 * which costs the layout nothing. `before:-inset-x-1` rather than a fixed width
 * so a long count grows its target too.
 */
function ReactionChip({
  reaction,
  label,
  onTap,
}: {
  readonly reaction: ReactionSummaryDto;
  readonly label: string;
  /** Absent on a read-only thread (D-163): the chip is shown, not pressable. */
  readonly onTap?: () => void;
}) {
  const previous = useRef({ count: reaction.count, mine: reaction.mine });
  const [popping, setPopping] = useState(false);

  useEffect(() => {
    const before = previous.current;
    previous.current = { count: reaction.count, mine: reaction.mine };
    if (before.count === reaction.count && before.mine === reaction.mine) return undefined;
    setPopping(true);
    const timer = setTimeout(() => setPopping(false), 260);
    return () => clearTimeout(timer);
  }, [reaction.count, reaction.mine]);

  return (
    <button
      type="button"
      onClick={onTap}
      disabled={onTap === undefined}
      aria-pressed={reaction.mine}
      aria-label={label}
      tabIndex={-1}
      className={`relative inline-flex items-center gap-1 rounded-pill px-2 py-1 text-xs leading-none shadow-panel ring-1 transition-colors before:absolute before:top-1/2 before:-inset-x-1 before:h-tap before:-translate-y-1/2 before:content-[''] ${
        popping ? 'animate-pop' : ''
      } ${
        reaction.mine
          ? 'bg-accent-soft text-accent-fg ring-accent'
          : 'bg-popover-bg text-text-secondary ring-hairline hover:bg-surface-hover'
      }`}
    >
      <span aria-hidden="true" className="text-sm leading-none">
        {REACTION_EMOJI[reaction.code] ?? reaction.code}
      </span>
      <span aria-hidden="true" className="font-medium tabular-nums">
        {reaction.count}
      </span>
    </button>
  );
}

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
 * **A summary, not a picker (UI redesign T4).** This row used to draw all six
 * quick-tap emoji under *every* message, which meant six characters of noise
 * on a message nobody had reacted to — the single biggest reason a thread was
 * unreadable. It now renders **nothing at all** until someone reacts, then
 * only the codes actually used, each with its count, as a pill tucked against
 * the bubble's bottom edge the way Messenger draws it. The caller's own
 * reaction is the one washed in `--color-accent-soft`.
 *
 * The six emoji moved into a popover behind an interaction: hover (or keyboard
 * focus) on desktop, long-press on mobile, both on the same 44px target that
 * sits at the bubble's bottom corner. Nothing about *what* a tap does changed —
 * same props, same `tap`, same optimistic write.
 *
 * **Optimistic, and never a dropped tap (Q-9, Q-10).** A tap shows at once
 * and the chip keeps showing the *last* tap while a request is in flight.
 * One request per message: a tap during it is coalesced, and when it settles
 * the last tap is sent if the server does not already hold it. Anything the
 * server says in between (a `ReactionFrame`, a history page, a `/sync` item)
 * lands under the tap rather than erasing it. A rejected call reverts to
 * what the server last said, never a pre-tap snapshot, and asks for a sync in
 * case it was applied with only its response lost. The rule is
 * `model/reactionIntent.ts`; `messagesStore` holds it; this file drives it.
 */
export function MessageFooter({ message, isMine }: MessageFooterProps) {
  const { t, text, locale } = useI18n();
  const auth = useAuthContext();
  const chatService = useChatService();
  const { translateEnabled, requestTranslate } = useMessageTranslation();
  const { smartReplyEnabled, requestAsk } = useAiAssistant();
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  // D-163: out of the group the thread is read-only. A reaction, reply, edit,
  // retract or ask-AI would be refused (403), so none of them is offered.
  const readOnly = useConversationsStore(
    (state) => state.conversations.find((c) => c.id === message.conversationId)?.left === true,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pressing, setPressing] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const longPressFired = useRef(false);
  // Above the bubble by default, below only when there is no room — i.e. for
  // the first message of a short thread, whose bubble is already near the
  // header. Measured once per open, against what the popover actually is
  // rather than against a guessed height: main's `Retract` row makes it taller
  // for your own messages than for anyone else's.
  const [placeBelow, setPlaceBelow] = useState(false);

  // The rule (one request in flight per message, the last tap wins, revert
  // to what the server last said) is `model/reactionIntent.ts`, held by
  // `messagesStore`. This only starts the request the store hands back.
  const tap = useCallback(
    (code: string) => {
      if (message.status !== 'sent' || auth.status !== 'signedIn') return;
      const send = useMessagesStore.getState().tapReaction(message.conversationId, message.id, code);
      if (send) void driveReaction(chatService, message.conversationId, message.id, send);
    },
    [auth.status, chatService, message],
  );

  // A popover over the thread has to close the way every other popover does:
  // a press anywhere else, or Escape. Both are listened for only while it is
  // open, so a thread of a hundred messages adds no listeners at rest.
  useEffect(() => {
    if (!pickerOpen) return;

    const closeOnOutside = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) setPickerOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [pickerOpen]);

  // `useLayoutEffect`, so a popover that has to flip does so before paint and
  // never blinks in the wrong place. The anchor is the bubble (the popover's
  // offset parent); "no room" is measured against the thread header, which is
  // what would otherwise cover it.
  useLayoutEffect(() => {
    if (!pickerOpen) {
      setPlaceBelow(false);
      return;
    }
    const popover = popoverRef.current;
    const anchor = popover?.offsetParent;
    if (!popover || !(anchor instanceof HTMLElement)) return;

    const anchorTop = anchor.getBoundingClientRect().top;
    const needed = popover.getBoundingClientRect().height + POPOVER_GAP_PX;
    setPlaceBelow(anchorTop - needed < HEADER_PX);
  }, [pickerOpen]);

  useEffect(() => () => clearTimeout(longPressTimer.current), []);

  const cancelLongPress = useCallback(() => {
    clearTimeout(longPressTimer.current);
    setPressing(false);
  }, []);

  // Touch has no hover, so the same target opens the picker on a long press.
  // The trigger fades in on pointerdown so the press has visible feedback
  // instead of being a gamble on an invisible control.
  const startLongPress = useCallback(() => {
    longPressFired.current = false;
    setPressing(true);
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      setPressing(false);
      setPickerOpen(true);
      // A long press on text also starts a selection; the menu is the answer.
      window.getSelection()?.removeAllRanges();
    }, LONG_PRESS_MS);
  }, []);

  // The trigger is hover-revealed, and on a device with no hover (a tablet, a
  // phone) it never shows — so a finger has nothing to press. There the whole
  // bubble is the long-press target, the way Messenger and Zalo do it. The
  // trigger stays out of the way (`pointer-events-none` below) so it neither
  // captures stray taps nor competes with the bubble. Native listeners, because
  // the bubble belongs to `MessageBubble`, which this release does not open.
  useEffect(() => {
    const bubble = rootRef.current?.parentElement;
    if (readOnly || !bubble || !window.matchMedia('(hover: none)').matches) return;

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') startLongPress();
    };
    const onContextMenu = (event: Event) => event.preventDefault();

    bubble.addEventListener('pointerdown', onDown);
    bubble.addEventListener('pointerup', cancelLongPress);
    bubble.addEventListener('pointercancel', cancelLongPress);
    bubble.addEventListener('pointerleave', cancelLongPress);
    bubble.addEventListener('contextmenu', onContextMenu);
    return () => {
      bubble.removeEventListener('pointerdown', onDown);
      bubble.removeEventListener('pointerup', cancelLongPress);
      bubble.removeEventListener('pointercancel', cancelLongPress);
      bubble.removeEventListener('pointerleave', cancelLongPress);
      bubble.removeEventListener('contextmenu', onContextMenu);
    };
  }, [message.status, readOnly, startLongPress, cancelLongPress]);

  const togglePicker = useCallback(() => {
    // A long press has already opened it; the click that follows the release
    // must not immediately close it again.
    if (longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    setPickerOpen((open) => !open);
  }, []);

  const choose = useCallback(
    (code: string) => {
      setPickerOpen(false);
      tap(code);
    },
    [tap],
  );

  const showTranslate = canTranslateMessage(message, translateEnabled);
  const handleTranslate = useCallback(() => {
    if (message.status !== 'sent') return;
    setPickerOpen(false);
    requestTranslate(message.id, message.conversationId, defaultTargetLang(locale));
  }, [locale, message, requestTranslate]);

  const showAsk = canAskAi(message, smartReplyEnabled);
  const handleAsk = useCallback(() => {
    if (message.status !== 'sent') return;
    setPickerOpen(false);
    requestAsk(message.id, message.conversationId, defaultTargetLang(locale));
  }, [locale, message, requestAsk]);

  // FR-5.7. The same action as the hover button, for touch: it lives in this menu.
  const handleReply = useCallback(() => {
    if (message.status !== 'sent') return;
    setPickerOpen(false);
    startReply(message.conversationId, message.id);
  }, [message]);

  // FR-5.12. Opens the composer on this message. It goes through a store because the
  // composer is a sibling of the thread, not a child of this bubble; focus follows, so
  // the keyboard lands where the text is to be changed.
  const handleEdit = useCallback(() => {
    if (message.status !== 'sent') return;
    setPickerOpen(false);
    useEditStore.getState().startEdit(message.conversationId, message.id);
    requestAnimationFrame(() => document.getElementById('thread-composer')?.focus());
  }, [message]);

  const [retracting, setRetracting] = useState(false);
  const [retractError, setRetractError] = useState<FailureText | null>(null);

  // FR-5.6, UC-09. Not optimistic: the marker replaces the text, and showing
  // it before the server agrees would hide a message that may still be there.
  const retract = useCallback(() => {
    if (!canRetract(message, isMine) || retracting) return;
    setRetracting(true);
    setRetractError(null);
    void chatService.retractMessage(message.conversationId, message.id).then((result) => {
      setRetracting(false);
      if (!result.ok) {
        setRetractError(apiErrorText(result.error));
        return;
      }
      mergeMessages(message.conversationId, [{ ...message, ...result.value, status: 'sent' }]);
    });
  }, [chatService, isMine, mergeMessages, message, retracting]);

  if (message.status !== 'sent') return null;

  if (readOnly) {
    const shown = message.reactions ?? [];
    if (shown.length === 0) return null;
    return (
      <div className={`flex flex-wrap gap-1 mt-0.5 ${isMine ? 'justify-end' : 'justify-start'}`}>
        {shown.map((reaction) => (
          <ReactionChip
            key={reaction.code}
            reaction={reaction}
            label={t('reaction.chip', { code: reaction.code, count: reaction.count })}
          />
        ))}
      </div>
    );
  }

  // Read at render, and the popover re-renders on every open, so the offer is as fresh as the open.
  const showEdit = pickerOpen && canEdit(message, isMine, Date.now());

  const reactions = message.reactions ?? [];
  const hasReactions = reactions.length > 0;
  const myCode = reactions.find((reaction) => reaction.mine)?.code;

  // With no reactions the row is an empty, zero-height box, so the trigger is
  // positioned off it rather than in it — nothing is added to the layout of a
  // message nobody has reacted to. With reactions, it sits just inboard of the
  // pills, which is where Messenger puts it.
  const triggerPlacement = hasReactions
    ? `top-1/2 -translate-y-1/2 ${isMine ? 'right-full mr-1' : 'left-full ml-1'}`
    : `top-0 -translate-y-[75%] ${isMine ? 'right-0' : 'left-0'}`;

  // `group-focus-within/msg` is the keyboard half of the hover: `ConversationPage`
  // marks each message row `group/msg` and moves focus between them with the
  // arrow keys, so the trigger appears on the message a keyboard user is on,
  // the same way it appears on the one a pointer is over.
  const triggerVisibility =
    pickerOpen || pressing
      ? 'opacity-100'
      : 'opacity-0 group-hover:opacity-100 group-focus-within/msg:opacity-100 focus-visible:opacity-100';

  return (
    <div ref={rootRef} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
      <div
        className={`group relative flex items-center ${
          hasReactions ? 'mt-0.5 flex-wrap gap-1' : ''
        } ${isMine ? 'justify-end' : 'justify-start'}`}
      >
        {reactions.map((reaction) => (
          <ReactionChip
            key={reaction.code}
            reaction={reaction}
            label={
              reaction.mine
                ? t('reaction.chipMine', { code: reaction.code, count: reaction.count })
                : t('reaction.chip', { code: reaction.code, count: reaction.count })
            }
            onTap={() => tap(reaction.code)}
          />
        ))}

        <button
          type="button"
          onClick={togglePicker}
          onPointerDown={startLongPress}
          onPointerUp={cancelLongPress}
          onPointerLeave={cancelLongPress}
          onPointerCancel={cancelLongPress}
          onContextMenu={(event) => event.preventDefault()}
          aria-haspopup="true"
          aria-expanded={pickerOpen}
          aria-label={t('reaction.add')}
          // OUT of the tab order (EVAL D12). One of these per message put the
          // composer 28 Tab presses away on the demo thread and would put it
          // two hundred away on a real one. `ConversationPage` reaches it with
          // ↑/↓ then Enter; `getByRole('button', { name: 'Add reaction' })`,
          // which three e2e suites use, is unaffected by tabindex.
          tabIndex={-1}
          className={`tap-target absolute z-10 inline-flex touch-none items-center justify-center transition-opacity [@media(hover:none)]:pointer-events-none ${triggerPlacement} ${triggerVisibility}`}
        >
          <span className="inline-flex size-7 items-center justify-center rounded-pill bg-popover-bg text-text-muted shadow-popover ring-1 ring-hairline">
            <SmileyIcon />
          </span>
        </button>

        {/* FR-5.7: the desktop Reply button, one trigger-width inboard of the reaction one. */}
        <ReplyAction
          message={message}
          placement={
            hasReactions
              ? `top-1/2 -translate-y-1/2 ${isMine ? 'right-full mr-10' : 'left-full ml-10'}`
              : `top-0 -translate-y-[75%] ${isMine ? 'right-9' : 'left-9'}`
          }
        />

        {retractError !== null && (
          <p role="alert" className="absolute top-full mt-1 text-micro text-danger">
            {text(retractError)}
          </p>
        )}
      </div>

      {/* The popover is a sibling of the pill row, not a child of it, and the
          row above is the only positioned element between here and the bubble
          — so this anchors to the **bubble** (`MessageBubble` marks it
          `relative`). `bottom-full` therefore clears the whole message instead
          of covering its text and its time (EVAL D14), which got worse when
          main added the taller `Retract` row. It is still a descendant of the
          bubble in the DOM, which is what `bubble(page, body).getByRole(...)`
          in the qa suite walks. */}
      {pickerOpen ? (
        <div
          ref={popoverRef}
          className={`absolute z-20 flex flex-col rounded-panel bg-popover-bg p-1 shadow-popover ring-1 ring-hairline ${
            placeBelow ? 'top-full mt-2' : 'bottom-full mb-2'
          } ${isMine ? 'right-0' : 'left-0'}`}
        >
          <div role="group" aria-label={t('reaction.group')} className="flex items-center gap-0.5">
            {TAP_CODES.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => choose(code)}
                aria-label={t('reaction.pick', { code })}
                aria-pressed={myCode === code}
                className={`inline-flex size-tap items-center justify-center rounded-pill text-xl leading-none transition-transform hover:scale-110 pointer-fine:size-hit ${
                  myCode === code ? 'bg-accent-soft ring-1 ring-accent' : 'hover:bg-surface-hover'
                }`}
              >
                <span aria-hidden="true">{REACTION_EMOJI[code]}</span>
              </button>
            ))}
          </div>

          {/* Copy, forward, pin (D-144) — their own component, one line here. */}
          <MessageActions message={message} onDone={() => setPickerOpen(false)} />

          {/* FR-5.6, UC-09 — retracting your own message (main, `0b2524f`),
                E18 FR-10.2 on-demand translation, and FR-10.4 @ottAI assistant reply.
                All live inside the message action popover so un-touched bubbles keep zero idle chrome. */}
          {(showTranslate || showAsk || canRetract(message, isMine) || canReplyTo(message) || showEdit) && (
            <div className="mt-1 flex flex-col border-t border-hairline pt-1">
              {canReplyTo(message) && (
                <button
                  type="button"
                  onClick={handleReply}
                  className="flex h-tap items-center gap-2 rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover panes:h-9"
                >
                  <ReplyIcon />
                  <span>{t('reply.action')}</span>
                </button>
              )}
              {showEdit && (
                <button
                  type="button"
                  onClick={handleEdit}
                  className="flex h-tap items-center gap-2 rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover pointer-fine:h-hit"
                >
                  <EditIcon />
                  <span>{t('msg.edit')}</span>
                </button>
              )}
              {showTranslate && (
                <button
                  type="button"
                  onClick={handleTranslate}
                  className="flex h-tap items-center gap-2 rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover pointer-fine:h-hit"
                >
                  <TranslateIcon />
                  <span>{t('ai.translate.action')}</span>
                </button>
              )}
              {showAsk && (
                <button
                  type="button"
                  onClick={handleAsk}
                  className="flex h-tap items-center gap-2 rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover pointer-fine:h-hit"
                >
                  <AssistantIcon />
                  <span>{t('ai.ask.action')}</span>
                </button>
              )}
              {canRetract(message, isMine) && (
                <button
                  type="button"
                  onClick={retract}
                  disabled={retracting}
                  aria-label={t('reaction.retractLabel')}
                  className="flex h-tap items-center rounded-field px-3 text-left text-sm font-medium text-danger hover:bg-surface-hover disabled:opacity-60 pointer-fine:h-hit"
                >
                  {retracting ? t('reaction.retracting') : t('reaction.retract')}
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Sends `first`, then whatever each settle says to send next, until the last
 * tap is what the server holds or a call fails. Outside the component, so a
 * footer that unmounts mid-flight (the pane scrolled, the thread closed) still
 * settles its intent instead of leaving the chip overlaid for ever.
 */
async function driveReaction(
  chatService: ChatService,
  conversationId: string,
  messageId: string,
  first: ReactionRequest,
): Promise<void> {
  let send: ReactionRequest | null = first;
  while (send) {
    let ok = false;
    try {
      const result =
        send.code === null
          ? await chatService.removeReaction(conversationId, messageId)
          : await chatService.setReaction(conversationId, messageId, send.code);
      ok = result.ok;
    } catch {
      ok = false;
    }
    const settled = useMessagesStore.getState().settleReaction(conversationId, messageId, ok);
    if (settled.resync) requestSync();
    send = settled.send;
  }
}

/** Inline, because the brief forbids an icon package. */
function SmileyIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="7.25" />
      <path d="M7 11.5c.8 1 1.8 1.5 3 1.5s2.2-.5 3-1.5" strokeLinecap="round" />
      <circle cx="7.4" cy="8.2" r=".9" fill="currentColor" stroke="none" />
      <circle cx="12.6" cy="8.2" r=".9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Inline pencil icon, for Edit. */
function EditIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="size-4 shrink-0 text-text-secondary"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 3.5l3 3L7 16l-3.5.5L4 13l9.5-9.5Z" />
    </svg>
  );
}

/** Inline translate icon (`BRIEF.md`). */
function TranslateIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="size-4 shrink-0 text-text-secondary"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.5 5.5h7M7 3.5v2m1.8 0c-.4 3-2 5.4-4.3 6.8M5.8 8.3c.9 1.3 2 2.4 3.3 3.2"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="m10.8 16.5 2.7-7 2.7 7m-4.5-2.2h3.6" />
    </svg>
  );
}

/** Inline AI spark icon (`BRIEF.md`). */
function AssistantIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="size-4 shrink-0 text-accent"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10 3 11.4 7.1 15.5 8.5 11.4 9.9 10 14 8.6 9.9 4.5 8.5 8.6 7.1 10 3Z"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.5 13 16.2 14.8 18 15.5 16.2 16.2 15.5 18 14.8 16.2 13 15.5 14.8 14.8 15.5 13Z"
      />
    </svg>
  );
}
