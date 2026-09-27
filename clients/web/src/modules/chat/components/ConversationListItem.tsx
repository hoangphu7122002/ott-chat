import { Link } from '@tanstack/react-router';
import type { ConversationDto } from '@chat/contract/api/conversation';

export interface ConversationListItemProps {
  readonly conversation: ConversationDto;
}

/**
 * A direct conversation has no name (GLOSSARY.md "Direct conversation"), so it
 * is labelled with the other person's current name (FR-1.3) — two direct
 * conversations must never look the same (W-13).
 */
function labelFor(conversation: ConversationDto): string {
  if (conversation.kind === 'group') return conversation.name ?? 'Unnamed group';
  return conversation.peerDisplayName ?? 'Direct message';
}

export function ConversationListItem({ conversation }: ConversationListItemProps) {
  return (
    <Link
      to="/c/$conversationId"
      params={{ conversationId: conversation.id }}
      className="flex items-center justify-between rounded-md px-4 py-3 hover:bg-slate-50"
      activeProps={{ className: 'bg-slate-100' }}
    >
      <span className="text-sm font-medium text-slate-900">{labelFor(conversation)}</span>
      <span className="flex items-center gap-2">
        {/* FR-8.1 — the caller's own unread count, computed by the server with the list. */}
        {conversation.unreadCount > 0 && (
          <span
            aria-label={`${conversation.unreadCount} unread`}
            data-testid="unread-badge"
            className="min-w-5 rounded-full bg-red-600 px-1.5 py-0.5 text-center text-xs font-semibold text-white"
          >
            {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
          </span>
        )}
        <span className="text-xs text-slate-400">{conversation.kind}</span>
      </span>
    </Link>
  );
}
