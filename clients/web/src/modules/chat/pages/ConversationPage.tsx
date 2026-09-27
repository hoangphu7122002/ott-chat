import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { getRouteApi, Link } from '@tanstack/react-router';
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
import { isNearBottom, scrollTopAfterPrepend, shouldLoadOlder } from '@web/modules/chat/model/scrollback';

// `getRouteApi` (rather than importing the route object from `routes/`) keeps
// this page decoupled from the router — `routes/router.tsx` is what wires the
// two together, and importing it back here would make them circular.
const routeApi = getRouteApi('/c/$conversationId');

export function ConversationPage() {
  const { conversationId } = routeApi.useParams();
  const auth = useAuthContext();
  const myUserId = auth.status === 'signedIn' ? auth.user.id : null;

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
  const { reportVisible } = useReadReceipts(conversationId, myUserId ?? '');
  useEffect(() => {
    reportVisible(messages);
  }, [reportVisible, messages]);

  // FR-3.2: scrolling up loads the previous page. The pane opens at the
  // newest message (the bottom), so reaching the top is something the reader
  // does, and a prepend keeps their place rather than jumping.
  const paneRef = useRef<HTMLDivElement>(null);
  const prependFrom = useRef<{ height: number; top: number } | null>(null);
  const pinnedToBottom = useRef(true);
  const initialScrollDone = useRef(false);

  useEffect(() => {
    initialScrollDone.current = false;
    pinnedToBottom.current = true;
  }, [conversationId]);

  const onPaneScroll = useCallback(() => {
    const pane = paneRef.current;
    if (!pane) return;
    pinnedToBottom.current = isNearBottom(pane.scrollTop, pane.clientHeight, pane.scrollHeight);
    if (!initialScrollDone.current || !shouldLoadOlder(pane.scrollTop, hasMore, loadingMore)) return;
    prependFrom.current = { height: pane.scrollHeight, top: pane.scrollTop };
    loadMore();
  }, [hasMore, loadMore, loadingMore]);

  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane || !loadedOnce) return;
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
    if (!pane || !loadedOnce || loadingMore || !hasMore) return;
    if (pane.scrollHeight <= pane.clientHeight) loadMore();
  }, [messages, loadedOnce, loadingMore, hasMore, loadMore]);

  if (loadError !== null) {
    return (
      <div
        role="alert"
        className="flex h-[70vh] flex-col items-center justify-center gap-3 rounded-md border border-slate-200 bg-white p-6 text-center"
      >
        <p className="text-sm text-slate-700">{loadError}</p>
        <Link to="/" className="text-sm font-medium text-slate-900 underline">
          Back to conversations
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-[70vh] flex-col rounded-md border border-slate-200 bg-white">
      {hasMore && (
        <button
          type="button"
          onClick={() => {
            const pane = paneRef.current;
            if (pane) prependFrom.current = { height: pane.scrollHeight, top: pane.scrollTop };
            loadMore();
          }}
          className="border-b border-slate-100 py-2 text-xs text-slate-500 hover:bg-slate-50"
        >
          Load older messages
        </button>
      )}

      <div
        ref={paneRef}
        onScroll={onPaneScroll}
        data-testid="message-pane"
        className="flex flex-1 flex-col gap-2 overflow-y-auto p-4"
      >
        {loadingMore && <p className="text-center text-xs text-slate-400">Loading older messages…</p>}
        {messages.map((message) => {
          const key = message.status === 'sent' ? message.id : message.clientMsgId;
          const isMine = message.senderId === myUserId;
          const failed = message.status === 'sending' && message.clientMsgId === failedClientMsgId;

          return (
            <MessageBubble
              key={key}
              message={message}
              isMine={isMine}
              failed={failed}
              {...(failed && failure !== null && { failedReason: failure.reason })}
              {...(failed && failure?.retryable === true && { onRetry: retry })}
            />
          );
        })}
      </div>

      <TypingIndicator typists={typists} />

      <Composer onSend={send} onTyping={onKeystroke} />
    </div>
  );
}
