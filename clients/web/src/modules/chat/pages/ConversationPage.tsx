import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { Link, Outlet, getRouteApi } from '@tanstack/react-router';
import { CallButtons } from '@web/modules/calls/components/CallButtons';
import { AiConsentDialog } from '@web/modules/chat/components/AiConsentDialog';
import { ForwardDialog } from '@web/modules/chat/components/ForwardDialog';
import { PinnedMessageBar } from '@web/modules/chat/components/PinnedMessageBar';
import { Composer } from '@web/modules/chat/components/Composer';
import { SummaryCard } from '@web/modules/chat/components/SummaryCard';
import { TypingIndicator } from '@web/modules/chat/components/TypingIndicator';
import { MessageBubble } from '@web/modules/chat/components/MessageBubble';
import { SystemLine } from '@web/modules/chat/components/SystemLine';
import { useAiAssistant } from '@web/modules/chat/hooks/useAiAssistant';
import { useConversationSummary } from '@web/modules/chat/hooks/useConversationSummary';
import { useRefreshGroup } from '@web/modules/chat/hooks/useGroupAdmin';
import { setTabConversationTitle } from '@web/modules/chat/hooks/tabTitle';
import {
  computeFallbackSummaryRange,
  computeUnreadSummaryRange,
  defaultTargetLang,
  extractAiQuestion,
  resolveAiStatusAnnouncement,
} from '@web/modules/chat/model/ai';
import type { AiLoadingSnapshot } from '@web/modules/chat/model/ai';
import { isSystemMessage, layoutThread } from '@web/modules/chat/model/thread-layout';
import { useMessages } from '@web/modules/chat/hooks/useMessages';
import { useUnseenMessages } from '@web/modules/chat/hooks/useUnseenMessages';
import { useJumpToMessage } from '@web/modules/chat/hooks/useJumpToMessage';
import { useFriendsOnline } from '@web/modules/chat/hooks/useFriendsOnline';
import { usePresenceOf } from '@web/modules/chat/hooks/usePresence';
import { PresenceStatus } from '@web/modules/chat/components/PresenceStatus';
import { useReadReceipts } from '@web/modules/chat/hooks/useReadReceipts';
import { useTyping } from '@web/modules/chat/hooks/useTyping';
import { useSendMessage } from '@web/modules/chat/hooks/useSendMessage';
import { useAuthContext } from '@web/modules/auth';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import { useConversationPreferences } from '@web/modules/chat/hooks/useConversationPreferences';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { UNKNOWN_PERSON_KEY, nameByUserId, personName } from '@web/modules/chat/model/display-name';
import { useNoticeToast } from '@web/shared/feedback';
import { useI18n } from '@web/shared/i18n';
import type { I18n } from '@web/shared/i18n';
import { AvatarView } from '@web/shared/components/AvatarView';
import { personAvatar } from '@web/shared/model/avatar';
import { avatarUrlByUserId, conversationAvatar } from '@web/modules/chat/model/avatar';
import { isNearBottom, scrollTopAfterPrepend, shouldLoadOlder } from '@web/modules/chat/model/scrollback';
import { appendedOwnMessage, messageKey, shouldFollowBottom } from '@web/modules/chat/model/follow';
import { fullTime, shortTime } from '@web/modules/chat/model/message-time';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';

// `getRouteApi` (rather than importing the route object from `routes/`) keeps
// this page decoupled from the router — `routes/router.tsx` is what wires the
// two together, and importing it back here would make them circular.
const routeApi = getRouteApi('/c/$conversationId');

function startOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

/** `Hôm nay` / `Hôm qua` / `12/09` / `12/09/2024`. */
/**
 * `Today` / `Hôm nay`, `Yesterday` / `Hôm qua`, then `26/09`.
 *
 * The two words are catalogue keys; the numeric form stays `dd/MM` in both
 * languages, for the reason written out in `ConversationListItem.formatRowTime`
 * — an `Intl` short date swaps day and month between `en-US` and `vi-VN`, so
 * the same day would read `09/26` on one side and `26/09` on the other, which
 * is two dates rather than one translated. A separator pill in the middle of a
 * thread is also the worst place in the app to change width per language.
 */
function dayLabel(iso: string, t: I18n['t']): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';

  const now = new Date();
  const daysAgo = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (daysAgo === 0) return t('thread.today');
  if (daysAgo === 1) return t('thread.yesterday');

  const day = String(at.getDate()).padStart(2, '0');
  const month = String(at.getMonth() + 1).padStart(2, '0');
  return at.getFullYear() === now.getFullYear() ? `${day}/${month}` : `${day}/${month}/${at.getFullYear()}`;
}

/** The info drawer's trigger (C1). Inline, like every icon here. */
function InfoIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.1" strokeLinecap="round" />
    </svg>
  );
}

/** Inline, because the brief forbids an icon package. Mobile's only way out of a thread (T1). */
function BackArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Inline summarize icon (`BRIEF.md`). */
function SummarizeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3.5 13.8 8.7 19 10.5 13.8 12.3 12 17.5 10.2 12.3 5 10.5 10.2 8.7 12 3.5Z"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M18.5 15.5 19.3 17.3 21 18 19.3 18.7 18.5 20.5 17.7 18.7 16 18 17.7 17.3 18.5 15.5Z"
      />
    </svg>
  );
}

function BannerDismissIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path strokeLinecap="round" d="M5 5l10 10M15 5 5 15" />
    </svg>
  );
}

/**
 * The title a screen reader and a browser tab see, and when it is honest.
 *
 * A conversation the list has not delivered yet has no name, and T3 chose to
 * print `Direct message` rather than make a second request for one. That was
 * right when nothing else arrived; now a real name lands a moment later, so the
 * wrong title corrects itself under the reader (EVAL D10). `null` means "we do
 * not know yet" and the header draws a skeleton instead of a guess. Still no
 * new request — that half of T3's decision stands.
 */

/** Announces only what was *appended*: `Tên: nội dung`, never the history. */
function announcementFor(message: ChatMessage, senderName: string | undefined, t: I18n['t']): string {
  const who = senderName ?? t('announce.someone');
  if (message.status === 'sent' && message.retractedAt !== undefined) return t('announce.retracted', { who });
  if (message.body !== '') return t('announce.body', { who, body: message.body });
  return t('announce.attachment', { who });
}

/**
 * Release #11 C3: a direct thread's avatar and name open the peer's profile
 * (`/u/:id`). A group, or a direct conversation with nobody in it yet, has no
 * one person to open, so it renders its children as before.
 */
function PeerProfileLink({
  peerUserId,
  name,
  children,
}: {
  readonly peerUserId: string | null;
  readonly name: string;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  if (peerUserId === null) return <>{children}</>;
  return (
    <Link
      to="/u/$userId"
      params={{ userId: peerUserId }}
      aria-label={t('people.viewProfile', { name })}
      className="-my-1 flex min-w-0 flex-1 items-center gap-3 rounded-field py-1 hover:bg-surface-hover"
    >
      {children}
    </Link>
  );
}

export function ConversationPage() {
  const { t, text, tp, locale } = useI18n();
  const { conversationId } = routeApi.useParams();
  const auth = useAuthContext();
  const myUserId = auth.status === 'signedIn' ? auth.user.id : null;

  // Read, never fetched: whatever the conversation list already loaded. A
  // header that had to ask the API for its own title would be a new request on
  // a page that makes none today, so it degrades to a generic label instead.
  const conversation = useConversationsStore((state) =>
    state.conversations.find((candidate) => candidate.id === conversationId),
  );
  // `loaded` is the store's own "a list has arrived at all" flag (W-15). It is
  // what tells a conversation we have not heard of yet apart from one that is
  // genuinely nameless, which is the whole of EVAL D10.
  const listLoaded = useConversationsStore((state) => state.loaded);
  const isGroup = conversation?.kind === 'group';
  // FR-2.11: opening a conversation marked unread by hand clears the flag. Goes
  // through the preferences call (the server also clears it on any read), once per open.
  const { change: changePreferences } = useConversationPreferences();
  const markedUnreadAt = conversation?.markedUnreadAt;
  const clearedFor = useRef<string | null>(null);
  useEffect(() => {
    if (markedUnreadAt === undefined || conversationId === undefined) return;
    if (clearedFor.current === `${conversationId}:${markedUnreadAt}`) return;
    clearedFor.current = `${conversationId}:${markedUnreadAt}`;
    void changePreferences(conversationId, { markedUnread: false });
  }, [markedUnreadAt, conversationId, changePreferences]);
  // D-163: out of the group, read-only. Every call below that live membership refuses is off for it.
  const left = conversation?.left === true;

  // T10 put the peer's name on the conversation, so a direct thread is titled
  // by the person it is with. `Direct message` survives only for a direct
  // conversation with no second member yet — and for a conversation the list
  // has not loaded, where there is no row to read a peer off at all. Both are
  // "there is nobody to name", not "we failed to name somebody".
  //
  // `null` is the third answer this used to lack: **not yet known**. A
  // deep-linked `/c/<id>` opened before the list arrives has no row to read a
  // peer off, and printing `Direct message` there was a title that changed
  // under the reader a second later (EVAL D10). A skeleton fills in instead.
  const title: string | null = isGroup
    ? (conversation.name ?? t('row.unnamedGroup'))
    : conversation === undefined
      ? listLoaded
        ? t('row.directMessage') // the list has spoken and has no such conversation
        : null // still arriving — say nothing rather than the wrong thing
      : conversation.peerUserId === null
        ? t('row.directMessage')
        : personName(conversation.peerDisplayName, t(UNKNOWN_PERSON_KEY));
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

  // The presence beat (FR-3.4, D-10) is the shell's now, for the whole session (`RootLayout`).
  //
  // The header's dot and status line (direct conversations only: a group has no single "online"
  // to show). FR-3.10, D-181: it reads the friends-online list the Friends screen shares — one
  // request for every friend, kept current by `presence` frames — so it updates the moment the
  // other person comes or goes. A direct conversation is between friends (D-159); a former
  // friend therefore reads offline, which is the privacy-safe direction. Until that list has been
  // read, or if it cannot be, the per-person pull below answers exactly as it always did.
  const peerUserId = isGroup ? null : (conversation?.peerUserId ?? null);
  const friendsOnline = useFriendsOnline();
  const pulledPeerOnline = usePresenceOf(friendsOnline.ready ? null : peerUserId);
  const peerOnline =
    peerUserId === null
      ? null
      : friendsOnline.ready
        ? friendsOnline.online.has(peerUserId)
        : pulledPeerOnline;
  const { messages, hasMore, loadedOnce, loadingMore, loadMore, loadError } = useMessages(conversationId);
  const { requestAsk } = useAiAssistant();
  const handleMessageSent = useCallback(
    (sent: SentMessage) => {
      if (extractAiQuestion(sent.body) === null) return;
      requestAsk(sent.id, conversationId, defaultTargetLang(locale));
    },
    [conversationId, locale, requestAsk],
  );
  // E06 (FR-11.1): a 429 on a send keeps the message, shows it as "Retrying…" and
  // says why once — the hook retries by itself, this only raises the notice.
  const rateLimitNotice = useNoticeToast();
  const { send, retryMessage, failedClientMsgId, failure } = useSendMessage(conversationId, {
    onRateLimited: () => rateLimitNotice.notify(t('send.rateLimited')),
    onSent: handleMessageSent,
  });
  // FR-3.5, D-11. The 3-second interval is inside the hook, and the server
  // holds the same limit — a rate limit only the client applies is not one.
  const { onKeystroke, typists } = useTyping(conversationId);

  // Read receipts (FR-3.7, FR-9.2). The pane scrolls as one, so "what is on
  // screen" is reported for the whole loaded page rather than per row: the
  // hook keeps only the highest `seq` anyway, and an IntersectionObserver per
  // bubble would be fifty observers to compute one number. It is debounced and
  // only ever moves forward, so re-reporting on every render costs nothing —
  // see `useReadReceipts`, where all three guards live.
  const { reportVisible, members, formerMembers, membersReady } = useReadReceipts(
    conversationId,
    myUserId ?? '',
    !left,
  );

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
  // The same two lists, for the picture beside a run (QA-1, D-122).
  const avatarsByUserId = useMemo(() => avatarUrlByUserId(members, formerMembers), [members, formerMembers]);
  useEffect(() => {
    if (!membersReady) return;
    reportVisible(messages);
  }, [membersReady, reportVisible, messages]);

  // E18: Summarize & translate integration (FR-10.2, FR-10.3).
  const { summarizeEnabled, requestSummarize } = useConversationSummary();
  const summaryState = useAiResultsStore((state) => state.summariesByConversation[conversationId]);
  const bannerDismissed = useAiResultsStore(
    (state) => state.dismissedUnreadByConversation[conversationId] === true,
  );
  const initialReadSeqRef = useRef<{ readonly conversationId: string; readonly lastReadSeq: number } | null>(
    null,
  );
  const [readSeqSnapshot, setReadSeqSnapshot] = useState<{
    readonly conversationId: string;
    readonly lastReadSeq: number;
  } | null>(null);
  const snapshottedLastReadSeq =
    readSeqSnapshot?.conversationId === conversationId ? readSeqSnapshot.lastReadSeq : null;

  useEffect(() => {
    initialReadSeqRef.current = null;
    setReadSeqSnapshot(null);
    useAiResultsStore.getState().closeConsentPrompt();
  }, [conversationId]);

  useEffect(() => {
    if (myUserId === null || !membersReady) return;
    if (initialReadSeqRef.current?.conversationId === conversationId) return;
    const me = members.find((m) => m.userId === myUserId);
    if (!me) return;
    const snapshot = { conversationId, lastReadSeq: me.lastReadSeq };
    initialReadSeqRef.current = snapshot;
    setReadSeqSnapshot(snapshot);
  }, [conversationId, members, membersReady, myUserId]);

  useEffect(() => {
    useAiResultsStore.getState().pruneRetractedMessages(messages);
  }, [messages]);

  const unreadRange = useMemo(
    () =>
      loadedOnce
        ? computeUnreadSummaryRange({
            messages,
            members,
            myUserId,
            initialLastReadSeq: snapshottedLastReadSeq,
          })
        : null,
    [loadedOnce, members, messages, myUserId, snapshottedLastReadSeq],
  );

  const fallbackSummaryRange = useMemo(
    () => computeFallbackSummaryRange(messages, members, myUserId),
    [members, messages, myUserId],
  );

  // C1: a system line that arrives while the thread is open (from history,
  // `/sync` or the socket) means the group changed. Re-read members and the
  // list, so names, the member count and the info drawer follow it. The
  // first page only sets the water mark, because `useReadReceipts` has just
  // fetched members anyway.
  const refreshGroup = useRefreshGroup();
  const lastSystemSeq = useRef<number | null>(null);
  useEffect(() => {
    lastSystemSeq.current = null;
  }, [conversationId]);
  useEffect(() => {
    if (!loadedOnce) return;
    let newest = 0;
    for (const message of messages) {
      if (message.status === 'sent' && isSystemMessage(message) && message.seq > newest) newest = message.seq;
    }
    if (lastSystemSeq.current === null) {
      lastSystemSeq.current = newest;
      return;
    }
    if (newest <= lastSystemSeq.current) return;
    lastSystemSeq.current = newest;
    void refreshGroup(conversationId);
  }, [messages, loadedOnce, conversationId, refreshGroup]);

  const threadRows = useMemo(() => layoutThread(messages, myUserId), [messages, myUserId]);

  // EVAL D12: `document.title` was the constant `ott-chat` on every screen, so
  // a reader with several tabs open — or a screen reader announcing the window
  // — could not tell one conversation from another. It follows the header, and
  // is put back on the way out so the list screen does not inherit it.
  useEffect(() => {
    if (title === null) return undefined;
    // D-190: through the one writer, so the unread count `(N)` stays composed with it.
    setTabConversationTitle(title);
    return () => {
      setTabConversationTitle(null);
    };
  }, [title]);

  /**
   * EVAL D13: a thread had **zero** `aria-live` regions, so a message arriving
   * while you were reading was completely silent.
   *
   * The message list *is* a `role="log"` now (it is a log, and `region` told a
   * screen reader nothing about that), but with `aria-live="off"`: a log's
   * implicit `polite` would read the whole previous page aloud every time the
   * reader scrolled up and one was prepended, and would double up with this
   * region. A one-line region that holds only the newest *appended* message
   * cannot do that, and it stays `polite`.
   *
   * Only messages that land after the first paint, and only other people's: a
   * message you just typed does not need reading back to you.
   */
  const [announcement, setAnnouncement] = useState('');
  const lastAnnouncedSeq = useRef<number | null>(null);
  useEffect(() => {
    const newest = messages.at(-1);
    if (!loadedOnce || newest === undefined || newest.status !== 'sent') return;
    // The first render of a thread establishes the water mark without speaking.
    if (lastAnnouncedSeq.current === null) {
      lastAnnouncedSeq.current = newest.seq;
      return;
    }
    if (newest.seq <= lastAnnouncedSeq.current) return;
    lastAnnouncedSeq.current = newest.seq;
    if (newest.senderId === myUserId || isSystemMessage(newest)) return;
    setAnnouncement(
      announcementFor(newest, personName(namesByUserId.get(newest.senderId), t(UNKNOWN_PERSON_KEY)), t),
    );
  }, [messages, loadedOnce, myUserId, namesByUserId, t]);

  // A different thread is a different water mark; without this, opening B after
  // A would announce B's newest message as if it had just arrived.
  useEffect(() => {
    lastAnnouncedSeq.current = null;
    setAnnouncement('');
  }, [conversationId]);

  // EVAL D13: announce AI summary/translation/@ottAI ask transitions politely once settled.
  const translationsByMessage = useAiResultsStore((state) => state.translationsByMessage);
  const asksByMessage = useAiResultsStore((state) => state.asksByMessage);
  const sentMessageIds = useMemo(() => {
    const ids = new Set<string>();
    for (const message of messages) {
      if (message.status === 'sent') ids.add(message.id);
    }
    return ids;
  }, [messages]);
  const aiLoadingRef = useRef<AiLoadingSnapshot | null>(null);
  useEffect(() => {
    const { announcementKey, startedLoading, next } = resolveAiStatusAnnouncement(
      aiLoadingRef.current,
      conversationId,
      summaryState,
      translationsByMessage,
      sentMessageIds,
      asksByMessage,
    );
    aiLoadingRef.current = next;
    if (announcementKey !== null) {
      setAnnouncement(t(announcementKey));
    } else if (startedLoading) {
      setAnnouncement('');
    }
  }, [conversationId, summaryState, translationsByMessage, asksByMessage, sentMessageIds, t]);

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
  // The same fact as `pinnedToBottom`, as state, because the jump-to-latest
  // pill has to appear and disappear with it.
  const [atBottom, setAtBottom] = useState(true);
  const initialScrollDone = useRef(false);
  const newestKey = useRef<string | null>(null);
  // Which row's time chip a tap has opened (touch has no hover).
  const [tappedKey, setTappedKey] = useState<string | null>(null);
  // Release #11 C4: search in the info drawer jumps here (`jumpStore`).
  useJumpToMessage(conversationId, paneRef, loadedOnce);

  useEffect(() => {
    initialScrollDone.current = false;
    pinnedToBottom.current = true;
    prependFrom.current = null;
    newestKey.current = null;
    setAtBottom(true);
    setTappedKey(null);
  }, [conversationId]);

  const { unseenCount, dividerSeq } = useUnseenMessages({
    conversationId,
    messages,
    loadedOnce,
    atBottom,
    myUserId,
    initialLastReadSeq: snapshottedLastReadSeq,
  });

  /** Remember where the reader is, so a prepended page can be undone below. */
  const markPrepend = useCallback(() => {
    const pane = paneRef.current;
    if (pane !== null) prependFrom.current = { height: pane.scrollHeight, top: pane.scrollTop };
  }, []);

  const onPaneScroll = useCallback(() => {
    const pane = paneRef.current;
    if (pane === null) return;
    const near = isNearBottom(pane.scrollTop, pane.clientHeight, pane.scrollHeight);
    pinnedToBottom.current = near;
    setAtBottom(near);
    if (!initialScrollDone.current || !shouldLoadOlder(pane.scrollTop, hasMore, loadingMore)) return;
    markPrepend();
    loadMore();
  }, [hasMore, loadMore, loadingMore, markPrepend]);

  /**
   * Keyboard access to a message, without a tab stop per message (EVAL D12).
   *
   * Measured before: 28 Tab presses from the rail to the composer on the demo's
   * group thread, because every bubble's *Add reaction* trigger was tabbable —
   * seventeen of those stops were the thread. A thread of two hundred messages
   * put the primary control of the screen two hundred presses away.
   *
   * So the trigger leaves the tab order (`tabIndex={-1}` in `MessageFooter`)
   * and the list becomes one stop with roving focus inside it, which is what
   * every list widget does: ↑/↓ move between messages, Home/End jump to the
   * ends, Enter or Space opens the focused message's reaction menu. The trigger
   * fades in on `group-focus-within/msg`, so the control a keyboard user is
   * about to press is visible before they press it.
   *
   * It clicks the trigger rather than lifting the popover's state up: which
   * message's menu is open is `MessageFooter`'s business and this page has no
   * reason to learn it.
   */
  // The popover trigger is found by its accessible name, which is now
  // translated — so the name has to come from the catalogue here too, or
  // Enter/Space on a focused message would work in English only.
  const addReactionLabel = t('reaction.add');
  const onListKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const list = listRef.current;
      if (list === null) return;

      const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-message="true"]'));
      if (rows.length === 0) return;
      const current = rows.findIndex((row) => row === document.activeElement);

      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        event.preventDefault();
        const target =
          event.key === 'Home'
            ? rows[0]
            : event.key === 'End'
              ? rows[rows.length - 1]
              : current === -1
                ? // Entering from the pane itself: ↓ starts at the top, ↑ at the
                  // newest message, which is the one the pane is scrolled to.
                  event.key === 'ArrowDown'
                  ? rows[0]
                  : rows[rows.length - 1]
                : rows[
                    Math.min(Math.max(current + (event.key === 'ArrowDown' ? 1 : -1), 0), rows.length - 1)
                  ];
        target?.focus();
        return;
      }

      if (event.key !== 'Enter' && event.key !== ' ') return;
      const trigger = rows[current]?.querySelector<HTMLElement>(`[aria-label="${addReactionLabel}"]`);
      if (trigger === null || trigger === undefined) return;
      event.preventDefault();
      trigger.click();
    },
    [addReactionLabel],
  );

  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (pane === null || !loadedOnce) return;
    // Own message appended since the last pass? Then the pane follows it even
    // from further up — the reader wants to see what they just sent.
    const appendedOwn = appendedOwnMessage(newestKey.current, messages, myUserId);
    const newest = messages.at(-1);
    newestKey.current = newest === undefined ? null : messageKey(newest);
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
    if (
      shouldFollowBottom({ nearBottom: pinnedToBottom.current, prependPending: from !== null, appendedOwn })
    ) {
      pane.scrollTop = pane.scrollHeight;
      pinnedToBottom.current = true;
    }
  }, [messages, loadedOnce, loadingMore, myUserId]);

  /** The pill: back to the newest message, and follow new ones again. */
  const jumpToLatest = useCallback(() => {
    const pane = paneRef.current;
    if (pane === null) return;
    prependFrom.current = null;
    pinnedToBottom.current = true;
    pane.scrollTop = pane.scrollHeight;
    setAtBottom(true);
    pane.focus({ preventScroll: true });
  }, []);

  /** A tap (or click) on a message toggles its time chip; controls inside it do not. */
  const onPaneClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('a, button, input, [role="menu"], video') !== null) return;
    const key = target.closest<HTMLElement>('[data-message="true"]')?.dataset['key'];
    if (key === undefined) return;
    setTappedKey((current) => (current === key ? null : key));
  }, []);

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
            aria-label={t('thread.back')}
            className="tap-target -ml-3 flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover panes:hidden"
          >
            <BackArrowIcon />
          </Link>
          <h2 className="ellipsis text-base font-bold text-text-primary">{title ?? ''}</h2>
        </header>
        <div
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-3 px-pane-x text-center"
        >
          <p className="text-sm text-text-secondary">{text(loadError)}</p>
          <Link to="/" className="text-sm font-semibold text-accent-fg hover:underline">
            {t('thread.back')}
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
    // `relative`: the containing block the info drawer (`/c/$id/info`, the
    // `<Outlet />` at the end) is positioned against. It covers this pane,
    // never the list pane beside it (plan §5).
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex h-header shrink-0 items-center gap-3 border-b border-hairline bg-panel-bg px-pane-x">
        {/* Mobile only: at two-pane widths the list is still on screen, so there
            is nothing to go back to. */}
        <Link
          to="/"
          aria-label={t('thread.back')}
          className="tap-target -ml-3 flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover panes:hidden"
        >
          <BackArrowIcon />
        </Link>

        {/* EVAL D10: until the list has named this conversation there is nothing
            honest to draw, so the header is a skeleton rather than a guess that
            rewrites itself a moment later. No extra request — see `title`. */}
        {title === null ? (
          <>
            <span
              aria-hidden="true"
              className="h-10 w-10 shrink-0 animate-pulse rounded-pill bg-surface-hover"
            />
            <div className="min-w-0 flex-1">
              <span
                aria-hidden="true"
                className="block h-3.5 w-40 max-w-[60%] animate-pulse rounded-pill bg-surface-hover"
              />
              <h2 className="sr-only">{t('thread.opening')}</h2>
            </div>
          </>
        ) : (
          <PeerProfileLink peerUserId={isGroup ? null : (conversation?.peerUserId ?? null)} name={title}>
            {/* The picture hides itself on error and the initials come back; the
                green dot is the peer's presence (a direct chat only — a group has
                no single "online"). */}
            <AvatarView avatar={avatar} size="md" online={!isGroup && peerOnline === true} />

            <div className="min-w-0 flex-1">
              {/*
               * The page's `h2`, not its `h1` (EVAL D12).
               *
               * The `h1` on every chat route is *Chats*, in the conversation list
               * pane's header — the pane is mounted on `/` **and** on `/c/:id`, and
               * it lives in `ConversationListPage.tsx`, which another task owns. So
               * there were two ways to give the thread a heading: demote the list's
               * to `h2`, or make the thread's an `h2` under it. The second is both
               * the one this task can reach and the truer nesting: the chat screen
               * is "Chats", and an open conversation is a section of it. One `h1`
               * per screen either way — which is what was actually missing.
               */}
              <h2 className="ellipsis text-base font-bold text-text-primary">{title}</h2>
              {isGroup && members.length > 0 && (
                <p className="ellipsis text-xs text-text-secondary">{tp('thread.members', members.length)}</p>
              )}
              {!isGroup && <PresenceStatus online={peerOnline} />}
            </div>
          </PeerProfileLink>
        )}

        {/* C1: the conversation info drawer is a route, so this is a link. */}
        {conversation !== undefined && (
          <div className="-mr-2 ml-auto flex shrink-0 items-center gap-0.5">
            {/* FR-14: a call is to a person, so only a direct conversation with someone in it has the buttons. */}
            {!isGroup && conversation.peerUserId !== null && (
              <CallButtons conversationId={conversationId} peerUserId={conversation.peerUserId} />
            )}
            {!left && summarizeEnabled && fallbackSummaryRange !== null && (
              <button
                type="button"
                aria-label={t('ai.summarize.label')}
                title={t('ai.summarize.label')}
                onClick={() => {
                  const target = unreadRange ?? fallbackSummaryRange;
                  requestSummarize(conversationId, target.fromSeq, target.toSeq, defaultTargetLang(locale));
                }}
                className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover"
              >
                <SummarizeIcon />
              </button>
            )}
            <Link
              to="/c/$conversationId/info"
              params={{ conversationId }}
              aria-label={t('group.info.open')}
              title={t('group.info.open')}
              className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover"
              activeProps={{ className: 'text-accent-fg' }}
            >
              <InfoIcon />
            </Link>
          </div>
        )}
      </header>

      {!left && summarizeEnabled && unreadRange !== null && !bannerDismissed && !summaryState?.visible && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline bg-accent-soft px-pane-x py-1.5">
          <button
            type="button"
            onClick={() =>
              requestSummarize(
                conversationId,
                unreadRange.fromSeq,
                unreadRange.toSeq,
                defaultTargetLang(locale),
              )
            }
            className="inline-flex min-h-tap items-center gap-2 rounded-field px-2 text-xs font-semibold text-accent-fg hover:underline pointer-fine:min-h-8"
          >
            <SummarizeIcon />
            <span>{t('ai.summarize.unreadBanner', { count: unreadRange.count })}</span>
          </button>
          <button
            type="button"
            aria-label={t('ai.summarize.dismissBanner')}
            title={t('ai.summarize.dismissBanner')}
            onClick={() => useAiResultsStore.getState().dismissUnreadBanner(conversationId)}
            className="tap-target inline-flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-panel-bg/60 hover:text-text-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
          >
            <BannerDismissIcon />
          </button>
        </div>
      )}

      <SummaryCard conversationId={conversationId} />

      {/* D-144 — the pinned message, and the dialog Forward opens. Both render nothing until used. */}
      {!left && <PinnedMessageBar conversationId={conversationId} />}
      <ForwardDialog />

      {/* The composer is the primary control on this screen and it is the last
          tab stop on it (EVAL D12). This is the first, and it is invisible
          until focused. `#thread-composer` is the textarea's own id. */}
      <a
        href="#thread-composer"
        className="sr-only z-30 rounded-field bg-accent text-sm font-semibold text-accent-contrast shadow-popover focus:not-sr-only focus:absolute focus:top-[calc(var(--spacing-header)+0.5rem)] focus:left-2 focus:px-4 focus:py-2.5"
      >
        {t('thread.skipToComposer')}
      </a>

      {/* EVAL D13. Only ever holds the newest *appended* message — never the
          history, so scrolling back through the thread announces nothing. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {/* `relative`: the containing block of the jump-to-latest pill. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={paneRef}
          onScroll={onPaneScroll}
          onKeyDown={onListKeyDown}
          onClick={onPaneClick}
          // One tab stop for the whole thread instead of one per message, and a
          // scrolling region a keyboard can actually reach. `log`, with live
          // announcements left to the `status` region above: see the
          // `announcement` comment. `scroll-pb-16` keeps a focused message clear
          // of the pill drawn over the bottom edge (WCAG 2.4.11).
          tabIndex={0}
          role="log"
          aria-live="off"
          aria-label={t('thread.history')}
          className="scroll-pane flex flex-1 scroll-pb-16 flex-col px-pane-x py-3 focus-visible:outline-offset-[-2px]"
          data-testid="thread-scroll"
        >
          {/* `mt-auto`: a thread with three messages in it sits at the bottom of
            the pane, next to the composer, rather than stranded at the top —
            the same way both reference apps behave. Once the content is taller
            than the pane the auto margin resolves to zero and does nothing. */}
          {/* EVAL D6, second half. Zero messages used to render the header, a
            blank pane and the composer — indistinguishable from a thread that
            failed to load, and now the *second screen of every new
            conversation*, because a 1:1 can be started from a contact. */}
          {loadedOnce && messages.length === 0 && (
            <div className="m-auto flex flex-col items-center justify-center gap-3 px-pane-x py-8 text-center">
              <AvatarView avatar={avatar} size="xl" />
              <p className="text-sm font-semibold text-text-primary">{t('thread.emptyTitle')}</p>
              <p className="max-w-xs text-sm leading-vn text-text-secondary">
                {isGroup
                  ? t('thread.emptyGroup')
                  : title === null
                    ? t('thread.emptyDirect')
                    : t('thread.emptyDirectNamed', { name: title })}
              </p>
            </div>
          )}

          <div ref={listRef} className={`flex flex-col ${messages.length === 0 ? '' : 'mt-auto'}`}>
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
                {loadingMore ? t('thread.loadingOlder') : t('thread.loadOlder')}
              </button>
            )}

            {threadRows.map((row) => {
              const { message, opensDay } = row;
              const key = message.status === 'sent' ? message.id : message.clientMsgId;
              // For C4's jump-to-message: every sent row, system or not, is
              // findable as `[data-seq="N"]` inside `thread-scroll`.
              const seqAttr = message.status === 'sent' ? { 'data-seq': message.seq } : {};

              const unreadDivider = message.status === 'sent' && message.seq === dividerSeq && (
                // A separator between two runs of messages, not a message: no
                // `data-message`, so the roving focus steps over it.
                <div
                  role="separator"
                  aria-label={t('thread.unreadDivider')}
                  data-testid="unread-divider"
                  className="my-day-gap flex items-center gap-3"
                >
                  <span aria-hidden="true" className="h-px flex-1 bg-accent" />
                  <span className="text-micro leading-none font-semibold text-accent">
                    {t('thread.unreadDivider')}
                  </span>
                  <span aria-hidden="true" className="h-px flex-1 bg-accent" />
                </div>
              );

              const daySeparator = opensDay && (
                <div className="my-day-gap flex justify-center">
                  {/* A chip, not a bare caption (EVAL D15). `Hôm nay` floating
                    grey in a run of messages read as a very short message
                    from nobody; on its own ground with a hairline it reads
                    as the divider it is — which is how Zalo draws it. */}
                  <span className="rounded-pill bg-panel-bg px-2.5 py-1 text-micro leading-none font-medium text-text-secondary ring-1 ring-hairline">
                    {dayLabel(message.createdAt, t)}
                  </span>
                </div>
              );

              // C1, plan §4: a system line is decided before any side, run or
              // receipt rule (`layoutThread`). Not a roving-focus message row
              // either: it has no reaction menu to open.
              if (row.kind === 'system') {
                return (
                  <div key={key} className="flex flex-col" data-system="true" {...seqAttr}>
                    {daySeparator}
                    {unreadDivider}
                    <SystemLine message={message} />
                  </div>
                );
              }

              const { isMine, startsRun, endsRun } = row;
              // Failed in this tab (`failedClientMsgId`), or failed before a reload and
              // restored from storage still marked so (BUG-013).
              const failedHere = message.status === 'sending' && message.clientMsgId === failedClientMsgId;
              const failed = failedHere || (message.status === 'sending' && message.failed !== undefined);
              const failedRetryable = failedHere ? failure?.retryable === true : failed;
              const gap = opensDay ? '' : startsRun ? 'mt-msg-gap' : 'mt-msg-gap-run';

              // The run *label* only in a group, and only on somebody else's
              // run: a direct thread has exactly one other person in it and
              // repeating their name over every run is noise the header already
              // carries. The **avatar** takes the name either way — it draws
              // initials, not a label, and a silhouette beside a named header
              // would be the identity gap T10 closed, still on screen.
              const resolvedName = isMine ? undefined : namesByUserId.get(message.senderId);
              const senderName =
                isGroup && !isMine ? personName(resolvedName, t(UNKNOWN_PERSON_KEY)) : undefined;
              const avatarName = resolvedName;
              const avatarUrl = isMine ? undefined : avatarsByUserId.get(message.senderId);

              return (
                <div key={key} className="flex flex-col">
                  {daySeparator}
                  {unreadDivider}
                  {/* `group/msg` + `tabIndex={-1}`: the roving-focus row that
                    `onListKeyDown` moves between, and the thing the reaction
                    trigger fades in for. Not tabbable — that is the 17 stops
                    this thread used to cost. */}
                  <div
                    data-message="true"
                    data-key={key}
                    {...seqAttr}
                    tabIndex={-1}
                    // The full date and time, on hover, for every message — the
                    // short time is only printed at the end of a run.
                    title={fullTime(message.createdAt, locale)}
                    className={`group/msg relative rounded-panel focus-visible:outline-offset-2 ${gap}`}
                  >
                    {/* What a screen reader hears before the bubble: who, and when. */}
                    <span className="sr-only">
                      {t('thread.srMessageMeta', {
                        who: isMine ? t('thread.srYou') : personName(resolvedName, t(UNKNOWN_PERSON_KEY)),
                        time: shortTime(message.createdAt, locale),
                      })}
                    </span>
                    {/* The time for a message that is not last in its run: on hover,
                      on keyboard focus, or after a tap. It sits in the gutter the
                      bubble (max 75% wide) leaves on the opposite side, so showing
                      it moves nothing. The run's last message already prints it. */}
                    {!endsRun && !failed && (
                      <time
                        aria-hidden="true"
                        dateTime={message.createdAt}
                        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-pill bg-surface-hover px-2 py-0.5 text-micro leading-none text-text-secondary tabular-nums transition-opacity group-focus-within/msg:opacity-100 group-hover/msg:opacity-100 motion-reduce:transition-none ${
                          isMine ? 'left-0' : 'right-0'
                        } ${tappedKey === key ? 'opacity-100' : 'opacity-0'}`}
                      >
                        {shortTime(message.createdAt, locale)}
                      </time>
                    )}
                    <MessageBubble
                      message={message}
                      isMine={isMine}
                      failed={failed}
                      startsRun={startsRun}
                      endsRun={endsRun}
                      {...(senderName !== undefined && { senderName })}
                      {...(avatarName !== undefined && { avatarName })}
                      {...(avatarUrl !== undefined && { avatarUrl })}
                      {...(failed && {
                        failedReason:
                          failedHere && failure !== null ? failure.reason : { key: 'bubble.failed' },
                      })}
                      {...(failed &&
                        failedRetryable &&
                        message.status === 'sending' && { onRetry: () => retryMessage(message) })}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {!atBottom && unseenCount > 0 && (
          <button
            type="button"
            onClick={jumpToLatest}
            aria-label={tp('thread.jumpLatestAria', unseenCount)}
            data-testid="jump-to-latest"
            className="absolute bottom-3 left-1/2 z-10 min-h-tap -translate-x-1/2 rounded-pill bg-accent px-4 text-xs font-semibold text-accent-contrast shadow-popover hover:bg-accent-strong pointer-fine:min-h-9"
          >
            {t('thread.jumpLatest', { count: unseenCount })}
          </button>
        )}
      </div>

      <div className="shrink-0">
        {left ? (
          // D-163: out of the group, the thread stays readable up to the moment they left.
          <p
            role="status"
            data-testid="left-notice"
            className="border-t border-border-subtle px-pane-x py-3 text-center text-sm text-text-secondary"
          >
            {t('thread.left.readOnly')}
          </p>
        ) : (
          <>
            <TypingIndicator typists={typists} />
            <Composer onSend={send} onTyping={onKeystroke} />
          </>
        )}
      </div>

      {/* `/c/$conversationId/info` — the info drawer (C1, plan §5). */}
      <Outlet />
      <AiConsentDialog />
      {rateLimitNotice.toastNode}
    </div>
  );
}
