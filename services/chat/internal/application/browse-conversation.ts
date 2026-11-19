import { err, forbidden, invalid, ok, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import { createGalleryKind } from '@chat/domain/gallery-kind.js';
import { historyAccess, type HistoryAccess } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import { createSearchQuery } from '@chat/domain/search-query.js';
import type { ConversationBrowser, MembershipRepository } from './ports.js';
import { ChatRate, takeRate } from './rate-rules.js';

export const DEFAULT_BROWSE_LIMIT = 30;
/** A page is capped, not refused: asking for more than this returns this many. */
export const MAX_BROWSE_LIMIT = 100;

export interface BrowsePage {
  readonly items: readonly Message[];
  /** The cursor for the next (older) page; `null` when there is none. */
  readonly nextBeforeSeq: number | null;
}

interface BrowseCursor {
  readonly conversationId: string;
  readonly callerId: string;
  readonly beforeSeq: number | null;
  readonly limit: number;
}

export interface ListMediaInput extends BrowseCursor {
  readonly kind: string;
}

export interface SearchMessagesInput extends BrowseCursor {
  readonly query: string;
}

type Ports = {
  memberships: MembershipRepository;
  browse: ConversationBrowser;
  /** E06 — only `searchMessages` counts against it. Absent: unlimited. */
  limiter?: RateLimiter | undefined;
};

type PageReader = (access: HistoryAccess, limit: number) => Promise<Result<readonly Message[], AppError>>;

/**
 * The rules both reads share, in one place so they cannot drift apart:
 *
 * - member only, read from the caller's own membership row (AGENTS rule 12);
 *   a removed member with nothing sealed is refused, never floored at 0.
 *   D-163: one who left or was removed reads up to the seq they left at;
 * - the floor is that membership's `joinedAtSeq` (FR-4.3) — a member cannot
 *   find by searching what they cannot scroll to;
 * - one row past the page is read to learn whether an older page exists, so
 *   `nextBeforeSeq` is `null` exactly at the end, and the last page is never
 *   an empty extra round trip.
 */
const readPage = async (
  ports: Ports,
  input: BrowseCursor,
  read: PageReader,
): Promise<Result<BrowsePage, AppError>> => {
  if (!Number.isInteger(input.limit) || input.limit < 1) {
    return err(invalid('limit must be a positive integer'));
  }
  const limit = Math.min(input.limit, MAX_BROWSE_LIMIT);

  const membership = await ports.memberships.findIncludingFormer(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  const access = historyAccess(membership.value);
  if (access === null) return err(forbidden('not a member of this conversation'));

  const rows = await read(access, limit + 1);
  if (!rows.ok) return rows;

  const hasMore = rows.value.length > limit;
  const items = hasMore ? rows.value.slice(0, limit) : rows.value;
  const oldest = items[items.length - 1];
  return ok({ items, nextBeforeSeq: hasMore && oldest !== undefined ? oldest.seq : null });
};

/**
 * D-123, FR-5.2 … FR-5.4 — the shared-media panel: one conversation's images,
 * videos or documents, newest first, under the caller's `joinedAtSeq` floor
 * (FR-4.3). Retracted attachments are not shown (FR-5.6).
 */
export const listMedia = async (
  ports: Ports,
  input: ListMediaInput,
): Promise<Result<BrowsePage, AppError>> => {
  const kind = createGalleryKind(input.kind);
  if (!kind.ok) return kind;
  return readPage(ports, input, (access, limit) =>
    ports.browse.mediaBefore(
      input.conversationId,
      kind.value,
      input.beforeSeq,
      access.floor,
      limit,
      access.ceiling,
    ),
  );
};

/**
 * D-123 — search in one conversation, accent-insensitive ("tran" finds
 * "Trần"), newest first, under the caller's `joinedAtSeq` floor (FR-4.3).
 * A retracted message never matches (FR-5.6). The query is refused (400)
 * when empty or over 100 characters after trimming; a query with no words in
 * it (only punctuation) is an empty page, and still needs membership.
 */
export const searchMessages = async (
  ports: Ports,
  input: SearchMessagesInput,
): Promise<Result<BrowsePage, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.search, input.callerId);
  if (!limited.ok) return limited;
  const query = createSearchQuery(input.query);
  if (!query.ok) return query;
  return readPage(ports, input, async (access, limit) =>
    query.value.terms.length === 0
      ? ok([])
      : ports.browse.searchBefore(
          input.conversationId,
          query.value.terms,
          input.beforeSeq,
          access.floor,
          limit,
          access.ceiling,
        ),
  );
};
