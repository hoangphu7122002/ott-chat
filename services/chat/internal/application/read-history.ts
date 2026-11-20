import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import { historyAccess } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { PollDto } from '@chat/contract/api/poll.js';
import type { MembershipRepository, MessageRepository, PollRepository, ReactionRepository } from './ports.js';
import { loadPollViews } from './poll-view.js';

export interface ReadHistoryInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly beforeSeq: number | null;
  readonly limit: number;
}

export interface ReactionSummary {
  readonly code: string;
  readonly count: number;
  readonly mine: boolean;
}

export interface ReadHistoryOutput {
  readonly messages: readonly Message[];
  /**
   * Empty when `reactions` port is absent (T1b, deploy-partial: an
   * environment not yet given `ChatDeps.reactions` must keep working, not
   * crash), or when the page itself is empty — never absent as a whole, so
   * callers do not need to guard a second optional layer on top of the map.
   */
  readonly reactions: ReadonlyMap<string, readonly ReactionSummary[]>;
  /** FR-5.17 — the tally of each live poll on the page, as the caller sees it. Empty when there is none or the port is absent. */
  readonly polls: ReadonlyMap<string, PollDto>;
}

/**
 * FR-3.2: a page of history, newest-first, before a cursor. FR-2.3: a
 * member sees history only from their own `joinedAtSeq` onward — read from
 * the caller's own membership row, never trusted from the request, so a
 * removed member (deleted membership) is refused rather than floored at 0
 * (AGENTS rule 12).
 *
 * D-163: someone who left or was removed still reads what was said while they
 * were in — up to `leftAtSeq`, never beyond. Reading is the only thing a former
 * member keeps; sending and delivery stay on the live-membership `find`.
 *
 * T1b: reactions are joined here, not in the handler — `summarise` needs
 * `callerId` to compute `mine`, the same per-caller data this use case
 * already holds to check membership, and the handler has no business
 * joining two read models itself. One `summarise` call for the whole page,
 * never one per message (N+1 on the hottest read path in the app).
 */
export const readHistory = async (
  ports: {
    memberships: MembershipRepository;
    messages: MessageRepository;
    reactions?: ReactionRepository;
    polls?: PollRepository;
  },
  input: ReadHistoryInput,
): Promise<Result<ReadHistoryOutput, AppError>> => {
  const membership = await ports.memberships.findIncludingFormer(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  const access = historyAccess(membership.value);
  if (access === null) return err(forbidden('not a member of this conversation'));

  const page = await ports.messages.historyBefore(
    input.conversationId,
    input.beforeSeq,
    access.floor,
    input.limit,
    access.ceiling,
  );
  if (!page.ok) return page;

  const polls = await loadPollViews(ports, page.value, input.callerId);
  if (!polls.ok) return polls;

  if (ports.reactions === undefined || page.value.length === 0) {
    return ok({ messages: page.value, reactions: new Map(), polls: polls.value });
  }

  const summary = await ports.reactions.summarise(
    page.value.map((message) => message.id),
    input.callerId,
  );
  if (!summary.ok) return summary;

  return ok({ messages: page.value, reactions: summary.value, polls: polls.value });
};
