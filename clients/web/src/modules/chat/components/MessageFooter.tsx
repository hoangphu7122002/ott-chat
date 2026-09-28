import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { useAuthContext } from '@web/modules/auth';
import { removeMyReaction, setMyReaction } from '@web/modules/chat/model/reactions';
import { canRetract } from '@web/modules/chat/model/retraction';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useI18n } from '@web/shared/i18n';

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
  const { t, text } = useI18n();
  const auth = useAuthContext();
  const chatService = useChatService();
  const mergeMessages = useMessagesStore((state) => state.mergeMessages);
  const [pending, setPending] = useState(false);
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
    }, LONG_PRESS_MS);
  }, []);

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
          <button
            key={reaction.code}
            type="button"
            onClick={() => tap(reaction.code)}
            aria-pressed={reaction.mine}
            aria-label={
              reaction.mine
                ? t('reaction.chipMine', { code: reaction.code, count: reaction.count })
                : t('reaction.chip', { code: reaction.code, count: reaction.count })
            }
            // Out of the tab order for the same reason the trigger is (EVAL
            // D12): a pill per reaction per message is again O(messages) tab
            // stops. Nothing is lost — the picker toggles the caller's own
            // reaction off exactly as tapping the pill does (`tap` checks
            // `wasMine`), and ↑/↓ then Enter is the route to it.
            tabIndex={-1}
            // 36x16 measured (EVAL D8), and every one of these is a button —
            // tapping your own removes it. The pill keeps its 16px *drawing*,
            // because T4's zero-height wrapper is what keeps an un-reacted
            // message free of layout; the 44px target is a `::before` overlay,
            // which costs the layout nothing. `before:-inset-x-1` rather than a
            // fixed width so a three-digit count grows its target too.
            className={`relative inline-flex items-center gap-0.5 rounded-pill px-1.5 py-0.5 text-[11px] leading-none shadow-panel ring-1 transition-colors before:absolute before:top-1/2 before:-inset-x-1 before:h-tap before:-translate-y-1/2 before:content-[''] ${
              reaction.mine
                ? 'bg-accent-soft text-accent ring-accent'
                : 'bg-panel-bg text-text-secondary ring-hairline hover:bg-surface-hover'
            }`}
          >
            <span aria-hidden="true" className="text-xs leading-none">
              {REACTION_EMOJI[reaction.code] ?? reaction.code}
            </span>
            <span aria-hidden="true" className="tabular-nums">
              {reaction.count}
            </span>
          </button>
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
          className={`tap-target absolute z-10 inline-flex touch-none items-center justify-center transition-opacity ${triggerPlacement} ${triggerVisibility}`}
        >
          <span className="inline-flex size-7 items-center justify-center rounded-pill bg-panel-bg text-text-muted shadow-popover ring-1 ring-hairline">
            <SmileyIcon />
          </span>
        </button>

        {retractError !== null && (
          <p role="alert" className="absolute top-full mt-1 text-[11px] text-danger">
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
          className={`absolute z-20 flex flex-col rounded-panel bg-panel-bg p-1 shadow-popover ring-1 ring-hairline ${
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
                className={`inline-flex size-tap items-center justify-center rounded-pill text-xl leading-none transition-transform hover:scale-110 panes:size-9 ${
                  myCode === code ? 'bg-accent-soft ring-1 ring-accent' : 'hover:bg-surface-hover'
                }`}
              >
                <span aria-hidden="true">{REACTION_EMOJI[code]}</span>
              </button>
            ))}
          </div>

          {/* FR-5.6, UC-09 — retracting your own message (main, `0b2524f`).
                It lives behind the same press the picker does rather than as a
                seventh control on every bubble: the brief's whole complaint
                about this row was that it shipped six affordances to a message
                nobody had touched. Its accessible name stays `retract message`,
                which `tests/e2e/qa/react-09.spec.ts` matches on. */}
          {canRetract(message, isMine) && (
            <button
              type="button"
              onClick={retract}
              disabled={retracting}
              aria-label={t('reaction.retractLabel')}
              className="mt-1 h-tap rounded-field border-t border-hairline px-3 text-left text-sm font-medium text-danger hover:bg-surface-hover disabled:opacity-60 panes:h-9"
            >
              {retracting ? t('reaction.retracting') : t('reaction.retract')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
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
