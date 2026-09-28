import { Link } from '@tanstack/react-router';
import { useAuthContext } from '@web/modules/auth';
import { ConversationListItem } from '@web/modules/chat/components/ConversationListItem';
import { useChatSocket } from '@web/modules/chat/hooks/useChatSocket';
import { useConversations } from '@web/modules/chat/hooks/useConversations';

export function ConversationListPage() {
  // One socket per signed-in session (release #4) — `connect`/`disconnect` are
  // idempotent, so this and `ConversationPage` both calling it still holds
  // exactly one connection, whichever screen is mounted.
  useChatSocket();
  const { conversations, loading, error } = useConversations();
  // Read once here rather than per row, so every row agrees on who "You" is.
  const auth = useAuthContext();
  const currentUserId = auth.status === 'signedIn' ? auth.user.id : null;

  // Every row in one render agrees on what "today" means, and the list does not
  // re-derive it per row.
  const now = new Date();

  // UC-01 starts from a person, and people are found on the contacts screen,
  // so the compose control is a link there rather than a modal this pane would
  // have to own. It is in the pane's header, not only in the empty state: a
  // user with three conversations still has to be able to start a fourth
  // (EVAL D4; `tests/e2e/qa/sweep-10-start-dm.spec.ts` clicks it from a
  // non-empty list).
  const newMessage = (
    <Link to="/contacts" className="text-sm font-semibold text-accent hover:underline">
      New message
    </Link>
  );

  return (
    // T1's contract: `scroll-pane` goes on the scrolling child, never on the
    // root — that is what buys a sticky header above a list that scrolls under
    // it. No bg-slate-* here: the list is chrome, so it is panel-bg.
    <div className="flex h-full min-h-0 flex-col bg-panel-bg">
      <header className="flex h-header shrink-0 items-center justify-between gap-2 border-b border-hairline px-pane-x">
        <h1 className="ellipsis text-lg font-semibold text-text-primary">Chats</h1>
        {newMessage}
      </header>

      <div className="scroll-pane flex-1">
        {error ? (
          <p role="alert" className="px-pane-x py-4 text-sm text-danger">
            {error}
          </p>
        ) : loading ? (
          // Never the empty state before the list has arrived: "No conversations
          // yet" is a claim about the user's data, not about the network (W-15,
          // main `a6bdf26`).
          <p role="status" aria-busy="true" className="px-pane-x py-8 text-center text-sm text-text-muted">
            Loading conversations…
          </p>
        ) : conversations.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-pane-x py-8 text-center">
            <p className="text-sm text-text-muted">No conversations yet.</p>
            {newMessage}
          </div>
        ) : (
          // Rendered in the order the API returns: newest activity first, silent
          // conversations last. Re-sorting here would fight the server and would
          // need a timestamp the row no longer shows.
          <nav aria-label="Conversations" className="py-1">
            {conversations.map((conversation) => (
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
