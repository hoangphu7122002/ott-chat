import { ConversationListItem } from '@web/modules/chat/components/ConversationListItem';
import { useChatSocket } from '@web/modules/chat/hooks/useChatSocket';
import { useConversations } from '@web/modules/chat/hooks/useConversations';

export function ConversationListPage() {
  // One socket per signed-in session (release #4) — `connect`/`disconnect` are
  // idempotent, so this and `ConversationPage` both calling it still holds
  // exactly one connection, whichever screen is mounted.
  useChatSocket();
  const { conversations, error } = useConversations();

  // Every row in one render agrees on what "today" means, and the list does not
  // re-derive it per row.
  const now = new Date();

  return (
    // The pane fills whatever box the shell hands it and scrolls on its own —
    // `scroll-pane` carries the min-height:0 that makes that work inside a flex
    // column. No bg-slate-* here: the list is chrome, so it is panel-bg.
    <div className="scroll-pane h-full bg-panel-bg">
      {error ? (
        <p role="alert" className="px-pane-x py-4 text-sm text-danger">
          {error}
        </p>
      ) : conversations.length === 0 ? (
        <p className="px-pane-x py-8 text-center text-sm text-text-muted">No conversations yet.</p>
      ) : (
        <nav aria-label="Conversations" className="py-1">
          {conversations.map((conversation) => (
            <ConversationListItem key={conversation.id} conversation={conversation} now={now} />
          ))}
        </nav>
      )}
    </div>
  );
}
