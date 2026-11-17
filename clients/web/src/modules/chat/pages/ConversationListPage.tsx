import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useAuthContext } from '@web/modules/auth';
import { ConversationListItem } from '@web/modules/chat/components/ConversationListItem';
import { ConversationSearch } from '@web/modules/chat/components/ConversationSearch';
import { CreateGroupDialog } from '@web/modules/chat/components/info/CreateGroupDialog';
import { useChatSocket } from '@web/modules/chat/hooks/useChatSocket';
import { useConversations } from '@web/modules/chat/hooks/useConversations';
import { filterConversations } from '@web/modules/chat/model/search';
import { EmptyState, emptyActionClass } from '@web/shared/components/EmptyState';
import { useI18n } from '@web/shared/i18n';

export function ConversationListPage() {
  // One socket per signed-in session (release #4) — `connect`/`disconnect` are
  // idempotent, so this and `ConversationPage` both calling it still holds
  // exactly one connection, whichever screen is mounted.
  useChatSocket();
  const { t, text } = useI18n();
  const { conversations, loading, error } = useConversations();
  // Read once here rather than per row, so every row agrees on who "You" is.
  const auth = useAuthContext();
  const currentUserId = auth.status === 'signedIn' ? auth.user.id : null;

  // Every row in one render agrees on what "today" means, and the list does not
  // re-derive it per row.
  const now = new Date();

  // T20. The query lives here, not in the store: it is this pane's view state,
  // it must not survive a route change into a conversation and back, and
  // nothing outside this screen has any use for it.
  //
  // The filter runs over the list the client already has — `listConversations`
  // is unpaginated, so this is the complete answer and not a partial one. No
  // request is added; the reasoning is written out in `model/search.ts`.
  const [query, setQuery] = useState('');
  // C1: "New group" opens a modal over whatever is on screen; it is not a
  // route, because it has nothing to deep-link to until the group exists.
  const [creatingGroup, setCreatingGroup] = useState(false);
  const trimmedQuery = query.trim();
  const matches = useMemo(
    () => filterConversations(conversations, trimmedQuery),
    [conversations, trimmedQuery],
  );

  // UC-01 starts from a person, and people are found on the contacts screen,
  // so the compose control is a link there rather than a modal this pane would
  // have to own. It is in the pane's header, not only in the empty state: a
  // user with three conversations still has to be able to start a fourth
  // (EVAL D4; `tests/e2e/qa/sweep-10-start-dm.spec.ts` clicks it from a
  // non-empty list).
  //
  // EVAL **D20**: this used to be rendered twice — here and in the empty state
  // — which gave a brand-new user two links with one accessible name, stacked.
  // Ambiguous to a screen reader and a strict-mode failure for anything asking
  // by name. The empty state's is now a *Start a conversation* button: a
  // different name because it is a different control, and the header's is the
  // one that survives a non-empty list.
  const newMessage = (
    <Link to="/contacts" className="tap-area text-sm font-semibold text-accent-fg hover:underline">
      {t('list.newMessage')}
    </Link>
  );

  return (
    // T1's contract: `scroll-pane` goes on the scrolling child, never on the
    // root — that is what buys a sticky header above a list that scrolls under
    // it. No bg-slate-* here: the list is chrome, so it is panel-bg.
    <div className="flex h-full min-h-0 flex-col bg-panel-bg">
      <header className="flex h-header shrink-0 items-center justify-between gap-2 border-b border-hairline px-pane-x">
        <h1 className="ellipsis text-lg font-bold text-text-primary">{t('list.title')}</h1>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setCreatingGroup(true)}
            className="tap-target flex items-center text-sm font-semibold text-accent-fg hover:underline"
          >
            {t('group.new')}
          </button>
          {newMessage}
        </div>
      </header>
      {creatingGroup && <CreateGroupDialog onClose={() => setCreatingGroup(false)} />}

      {/* Below the header's hairline, so the two panes' headers keep the same
          height and the same `y` at ≥768 — and outside the `<nav>` below, so a
          control in the chrome can never be found as a conversation row.
          Only once there is something to search: a field over an empty list is
          a dead end, and the empty state reads better without it. */}
      {!loading && error === null && conversations.length > 0 && (
        <ConversationSearch value={query} onChange={setQuery} />
      )}

      <div className="scroll-pane flex-1">
        {error ? (
          <p role="alert" className="px-pane-x py-4 text-sm text-danger">
            {text(error)}
          </p>
        ) : loading ? (
          // Never the empty state before the list has arrived: "No conversations
          // yet" is a claim about the user's data, not about the network (W-15,
          // main `a6bdf26`).
          <p role="status" aria-busy="true" className="px-pane-x py-8 text-center text-sm text-text-muted">
            {t('list.loading')}
          </p>
        ) : conversations.length === 0 ? (
          <EmptyState
            illustration="chats"
            action={
              // A call to action with a button's weight, not a third line of
              // prose — this is the only thing there is to do on this screen.
              // `min-h-tap` because at 390 the empty state IS the screen.
              <Link to="/contacts" className={emptyActionClass}>
                {t('list.startConversation')}
              </Link>
            }
          >
            {t('list.empty')}
          </EmptyState>
        ) : matches.length === 0 ? (
          // A claim about the *query*, never about the account. "No
          // conversations yet." says the user has none; this says none of the
          // ones they have match what they typed, and the two must not be the
          // same sentence — main's `a6bdf26` drew exactly this line between
          // *loading* and *empty*, one step earlier.
          <p role="status" className="px-pane-x py-8 text-center text-sm text-text-muted">
            {t('list.noMatch', { query: trimmedQuery })}
          </p>
        ) : (
          // Rendered in the order the API returns: newest activity first, silent
          // conversations last. Re-sorting here would fight the server and would
          // need a timestamp the row no longer shows.
          <nav aria-label={t('list.landmark')} className="py-1">
            {matches.map((conversation) => (
              <ConversationListItem
                key={conversation.id}
                conversation={conversation}
                currentUserId={currentUserId}
                now={now}
              />
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}
