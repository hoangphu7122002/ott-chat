import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Link, getRouteApi } from '@tanstack/react-router';
import { Composer } from '@web/modules/chat/components/Composer';
import { TypingIndicator } from '@web/modules/chat/components/TypingIndicator';
import { MessageBubble } from '@web/modules/chat/components/MessageBubble';
import { useChatSocket } from '@web/modules/chat/hooks/useChatSocket';
import { useMessages } from '@web/modules/chat/hooks/useMessages';
import { usePresenceHeartbeat } from '@web/modules/chat/hooks/usePresence';
import { useReadReceipts } from '@web/modules/chat/hooks/useReadReceipts';
import { useTyping } from '@web/modules/chat/hooks/useTyping';
import { useSendMessage } from '@web/modules/chat/hooks/useSendMessage';
import { useAuthContext } from '@web/modules/auth';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { nameByUserId, personName } from '@web/modules/chat/model/display-name';
import {
  AVATAR_SHAPE_CLASS,
  GROUP_GLYPH_PATH,
  PERSON_GLYPH_PATH,
  personAvatar,
} from '@web/shared/model/avatar';
import { conversationAvatar } from '@web/modules/chat/model/avatar';
import { isNearBottom, scrollTopAfterPrepend, shouldLoadOlder } from '@web/modules/chat/model/scrollback';
import type { ChatMessage } from '@web/modules/chat/model/types';

// `getRouteApi` (rather than importing the route object from `routes/`) keeps
// this page decoupled from the router — `routes/router.tsx` is what wires the
// two together, and importing it back here would make them circular.
const routeApi = getRouteApi('/c/$conversationId');

/**
 * How far apart two messages from the same sender may be and still read as one
 * run. Five minutes is what both reference apps use; past it the second message
 * is a new thought and deserves its own timestamp.
 */
const RUN_BREAK_MS = 5 * 60 * 1000;

function startOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

function sameDay(a: string, b: string): boolean {
  return startOfDay(new Date(a)) === startOfDay(new Date(b));
}

/** `Hôm nay` / `Hôm qua` / `12/09` / `12/09/2024`. */
function dayLabel(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';

  const now = new Date();
  const daysAgo = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (daysAgo === 0) return 'Hôm nay';
  if (daysAgo === 1) return 'Hôm qua';

  const day = String(at.getDate()).padStart(2, '0');
  const month = String(at.getMonth() + 1).padStart(2, '0');
  return at.getFullYear() === now.getFullYear() ? `${day}/${month}` : `${day}/${month}/${at.getFullYear()}`;
}

/** Same sender, same day, close in time — the three things that make a run. */
function continuesRun(previous: ChatMessage, next: ChatMessage): boolean {
  if (previous.senderId !== next.senderId) return false;
  if (!sameDay(previous.createdAt, next.createdAt)) return false;
  return new Date(next.createdAt).getTime() - new Date(previous.createdAt).getTime() < RUN_BREAK_MS;
}

/** Inline, because the brief forbids an icon package. Mobile's only way out of a thread (T1). */
function BackArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ConversationPage() {
  const { conversationId } = routeApi.useParams();
  const auth = useAuthContext();
  const myUserId = auth.status === 'signedIn' ? auth.user.id : null;

  // Read, never fetched: whatever the conversation list already loaded. A
  // header that had to ask the API for its own title would be a new request on
  // a page that makes none today, so it degrades to a generic label instead.
  const conversation = useConversationsStore((state) =>
    state.conversations.find((candidate) => candidate.id === conversationId),
  );
  const isGroup = conversation?.kind === 'group';

  // T10 put the peer's name on the conversation, so a direct thread is titled
  // by the person it is with. `Direct message` survives only for a direct
  // conversation with no second member yet — and for a conversation the list
  // has not loaded, where there is no row to read a peer off at all. Both are
  // "there is nobody to name", not "we failed to name somebody".
  const title = isGroup
    ? (conversation.name ?? 'Unnamed group')
    : conversation === undefined || conversation.peerUserId === null
      ? 'Direct message'
      : personName(conversation.peerDisplayName);
  /**
   * The header's avatar is the *same object* the list row draws (T17): one
   * hash, one palette, one seed, one shape. It used to be a second palette
   * seeded on `conversation.id`, so a direct thread's header was a different
   * colour from its own row and from the peer's own messages — and it drew a
   * group as a circle, contradicting the shape that replaced the word "group".
   *
   * A conversation the list has not loaded has no peer to be an avatar of, so
   * it seeds on the id in the route and falls back to the silhouette.
   */
  const avatar =
    conversation === undefined
      ? personAvatar({ seedFallback: conversationId })
      : conversationAvatar(conversation);

  // One socket per signed-in session (release #4) — see the comment in
  // ConversationListPage, which calls the same hook.
  useChatSocket();
  // Presence by pull (FR-3.4, D-10): a beat every 60s while this tab is
  // visible, and nothing else. Nobody is notified; who is online is read on
  // demand. See `usePresence` for why push was ruled out.
  usePresenceHeartbeat(myUserId !== null);
  const { messages, hasMore, loadedOnce, loadingMore, loadMore, loadError } = useMessages(conversationId);
  const { send, retry, failedClientMsgId, failure } = useSendMessage(conversationId);
  // FR-3.5, D-11. The 3-second interval is inside the hook, and the server
  // holds the same limit — a rate limit only the client applies is not one.
  const { onKeystroke, typists } = useTyping(conversationId);

  // Read receipts (FR-3.7, FR-9.2). The pane scrolls as one, so "what is on
  // screen" is reported for the whole loaded page rather than per row: the
  // hook keeps only the highest `seq` anyway, and an IntersectionObserver per
  // bubble would be fifty observers to compute one number. It is debounced and
  // only ever moves forward, so re-reporting on every render costs nothing —
  // see `useReadReceipts`, where all three guards live.
  const { reportVisible, members, formerMembers } = useReadReceipts(conversationId, myUserId ?? '');

  // One `userId -> displayName` lookup for the whole thread, over the members
  // page that `useReadReceipts` already fetched — no extra request. It spans
  // `items` **and** `formerMembers` so a message from somebody who has since
  // left keeps its name; everything that counts people still counts `items`.
  //
  // T13 is adding `senderDisplayName` to `MessageDto` off the same join. When
  // it lands, the `senderName` below can read `message.senderDisplayName`
  // directly and stop waiting on the members request — that is the only line
  // that changes. The lookup itself stays: `ReadIndicator` names readers from
  // `lastReadSeq`, which is member state and will never be on a message.
  const namesByUserId = useMemo(() => nameByUserId(members, formerMembers), [members, formerMembers]);
  useEffect(() => {
    reportVisible(messages);
  }, [reportVisible, messages]);

  // Scroll. A thread opens at its newest message — the pane used to open at
  // the top with the newest message clipped under the composer (T3) — and
  // scrolling back up loads the previous page without losing the reader's
  // place (FR-3.2, main `b9ce860`). The three decisions are pure functions in
  // `model/scrollback.ts` and are unit-tested there; this only wires them to a
  // DOM node.
  const paneRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const prependFrom = useRef<{ height: number; top: number } | null>(null);
  const pinnedToBottom = useRef(true);
  const initialScrollDone = useRef(false);

  useEffect(() => {
    initialScrollDone.current = false;
    pinnedToBottom.current = true;
    prependFrom.current = null;
  }, [conversationId]);

  /** Remember where the reader is, so a prepended page can be undone below. */
  const markPrepend = useCallback(() => {
    const pane = paneRef.current;
    if (pane !== null) prependFrom.current = { height: pane.scrollHeight, top: pane.scrollTop };
  }, []);

  const onPaneScroll = useCallback(() => {
    const pane = paneRef.current;
    if (pane === null) return;
    pinnedToBottom.current = isNearBottom(pane.scrollTop, pane.clientHeight, pane.scrollHeight);
    if (!initialScrollDone.current || !shouldLoadOlder(pane.scrollTop, hasMore, loadingMore)) return;
    markPrepend();
    loadMore();
  }, [hasMore, loadMore, loadingMore, markPrepend]);

  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (pane === null || !loadedOnce) return;
    if (!initialScrollDone.current) {
      pane.scrollTop = pane.scrollHeight;
      initialScrollDone.current = true;
      return;
    }
    const from = prependFrom.current;
    if (from !== null && !loadingMore) {
      pane.scrollTop = scrollTopAfterPrepend(from.height, pane.scrollHeight, from.top);
      prependFrom.current = null;
      return;
    }
    if (from === null && pinnedToBottom.current) pane.scrollTop = pane.scrollHeight;
  }, [messages, loadedOnce, loadingMore]);

  // A first page too short to scroll cannot be scrolled up, so it asks for the
  // next one itself until the pane overflows or there is nothing older.
  useEffect(() => {
    const pane = paneRef.current;
    if (pane === null || !loadedOnce || loadingMore || !hasMore) return;
    if (pane.scrollHeight <= pane.clientHeight) loadMore();
  }, [messages, loadedOnce, loadingMore, hasMore, loadMore]);

  // An image or a video poster finishing its load makes the thread taller
  // after React is done rendering; without this the newest message slides back
  // under the fold exactly when an attachment is what you wanted to see. It
  // defers to a pending prepend: restoring the reader's place beats following
  // the bottom, and only one of the two can win.
  useEffect(() => {
    const list = listRef.current;
    if (list === null || typeof ResizeObserver === 'undefined') return undefined;

    const observer = new ResizeObserver(() => {
      const pane = paneRef.current;
      if (pane === null || prependFrom.current !== null || !pinnedToBottom.current) return;
      pane.scrollTop = pane.scrollHeight;
    });
    observer.observe(list);

    return () => {
      observer.disconnect();
    };
  }, []);

  // FR-7.2 (main, `549eb60`): a thread you cannot read says why. A blank pane
  // is indistinguishable from an empty conversation, which is the one thing a
  // reader must be able to tell apart.
  if (loadError !== null) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex h-header shrink-0 items-center gap-3 border-b border-hairline bg-panel-bg px-pane-x">
          <Link
            to="/"
            aria-label="Back to conversations"
            className="tap-target -ml-3 flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover panes:hidden"
          >
            <BackArrowIcon />
          </Link>
          <p className="ellipsis text-sm font-semibold text-text-primary">{title}</p>
        </header>
        <div
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-3 px-pane-x text-center"
        >
          <p className="text-sm text-text-secondary">{loadError}</p>
          <Link to="/" className="text-sm font-semibold text-accent hover:underline">
            Back to conversations
          </Link>
        </div>
      </div>
    );
  }

  return (
    // No height, no border, no background: the shell (T1) hands this page a
    // pane that is already exactly the right size and already painted
    // `--color-thread-bg`. All this adds is the column — header, the one
    // scrolling child, composer — and `min-h-0` so the child may actually
    // scroll instead of pushing the composer off the bottom.
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-header shrink-0 items-center gap-3 border-b border-hairline bg-panel-bg px-pane-x">
        {/* Mobile only: at two-pane widths the list is still on screen, so there
            is nothing to go back to. */}
        <Link
          to="/"
          aria-label="Back to conversations"
          className="tap-target -ml-3 flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover panes:hidden"
        >
          <BackArrowIcon />
        </Link>

        <span
          aria-hidden="true"
          className={`relative flex h-10 w-10 shrink-0 select-none items-center justify-center overflow-hidden text-sm font-semibold text-accent-contrast ${AVATAR_SHAPE_CLASS[avatar.shape]}`}
          style={{ backgroundColor: avatar.color }}
        >
          {avatar.initials ?? (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
              <path d={avatar.glyph === 'group' ? GROUP_GLYPH_PATH : PERSON_GLYPH_PATH} />
            </svg>
          )}
          {avatar.imageUrl !== null && (
            // Drawn over the initials rather than instead of them, so a group
            // picture that fails to load degrades to the same fallback the list
            // row shows and never to the browser's broken-image glyph.
            <img
              key={avatar.imageUrl}
              src={avatar.imageUrl}
              alt=""
              onError={(event) => {
                event.currentTarget.style.display = 'none';
              }}
              className="absolute inset-0 h-full w-full object-cover"
            />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <p className="ellipsis text-sm font-semibold text-text-primary">{title}</p>
          {isGroup && members.length > 0 && (
            <p className="ellipsis text-xs text-text-secondary">{members.length} members</p>
          )}
        </div>
      </header>

      <div
        ref={paneRef}
        onScroll={onPaneScroll}
        className="scroll-pane flex flex-1 flex-col px-pane-x py-3"
        data-testid="thread-scroll"
      >
        {/* `mt-auto`: a thread with three messages in it sits at the bottom of
            the pane, next to the composer, rather than stranded at the top —
            the same way both reference apps behave. Once the content is taller
            than the pane the auto margin resolves to zero and does nothing. */}
        <div ref={listRef} className="mt-auto flex flex-col">
          {/* Only when there is genuinely something older: `hasMore` is
              `nextBeforeSeq !== null`, so an empty or fully-loaded thread does
              not offer to load a page that does not exist (EVAL D6). */}
          {hasMore && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => {
                markPrepend();
                loadMore();
              }}
              className="mx-auto mb-2 rounded-pill bg-surface-hover px-3 py-1.5 text-xs text-text-secondary hover:bg-surface-selected disabled:opacity-60"
            >
              {loadingMore ? 'Loading older messages…' : 'Load older messages'}
            </button>
          )}

          {messages.map((message, index) => {
            const key = message.status === 'sent' ? message.id : message.clientMsgId;
            const isMine = message.senderId === myUserId;
            const failed = message.status === 'sending' && message.clientMsgId === failedClientMsgId;

            const previous = index > 0 ? messages[index - 1] : undefined;
            const next = index + 1 < messages.length ? messages[index + 1] : undefined;

            const opensDay = previous === undefined || !sameDay(previous.createdAt, message.createdAt);
            const startsRun = opensDay || previous === undefined || !continuesRun(previous, message);
            const endsRun = next === undefined || !continuesRun(message, next);

            const gap = opensDay ? '' : startsRun ? 'mt-msg-gap' : 'mt-msg-gap-run';

            // The run *label* only in a group, and only on somebody else's
            // run: a direct thread has exactly one other person in it and
            // repeating their name over every run is noise the header already
            // carries. The **avatar** takes the name either way — it draws
            // initials, not a label, and a silhouette beside a named header
            // would be the identity gap T10 closed, still on screen.
            const resolvedName = isMine ? undefined : namesByUserId.get(message.senderId);
            const senderName = isGroup && !isMine ? personName(resolvedName) : undefined;
            const avatarName = resolvedName;

            return (
              <div key={key} className="flex flex-col">
                {opensDay && (
                  <div className="my-day-gap flex justify-center">
                    <span className="text-xs text-text-muted">{dayLabel(message.createdAt)}</span>
                  </div>
                )}
                <div className={gap}>
                  <MessageBubble
                    message={message}
                    isMine={isMine}
                    failed={failed}
                    startsRun={startsRun}
                    endsRun={endsRun}
                    {...(senderName !== undefined && { senderName })}
                    {...(avatarName !== undefined && { avatarName })}
                    {...(failed && failure !== null && { failedReason: failure.reason })}
                    {...(failed && failure?.retryable === true && { onRetry: retry })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="shrink-0">
        <TypingIndicator typists={typists} />
        <Composer onSend={send} onTyping={onKeystroke} />
      </div>
    </div>
  );
}
