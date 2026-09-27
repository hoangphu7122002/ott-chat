import { Link } from '@tanstack/react-router';
import { ConversationListItem } from '@web/modules/chat/components/ConversationListItem';
import { useChatSocket } from '@web/modules/chat/hooks/useChatSocket';
import { useConversations } from '@web/modules/chat/hooks/useConversations';

export function ConversationListPage() {
  // One socket per signed-in session (release #4) — `connect`/`disconnect` are
  // idempotent, so this and `ConversationPage` both calling it still holds
  // exactly one connection, whichever screen is mounted.
  useChatSocket();
  const { conversations, error } = useConversations();

  if (error) {
    return (
      <p role="alert" className="text-sm text-red-600">
        {error}
      </p>
    );
  }

  // UC-01 starts from a person; people are found on the contacts screen.
  const newMessage = (
    <Link to="/contacts" className="text-sm font-medium text-slate-900 underline">
      New message
    </Link>
  );

  if (conversations.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-slate-500">No conversations yet.</p>
        {newMessage}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-end">{newMessage}</div>
      <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
        {conversations.map((conversation) => (
          <ConversationListItem key={conversation.id} conversation={conversation} />
        ))}
      </div>
    </div>
  );
}
