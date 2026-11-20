import { and, desc, eq, gt, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ConversationBrowser } from '@chat/application/ports.js';
import { LINK_BODY_PATTERN, type GalleryKind } from '@chat/domain/gallery-kind.js';
import { messages, users } from './schema.js';
import { toMessage } from './rows.js';
import { messageSystemPeopleSql } from './system-people.js';
import { replyPreviewOf } from './reply-preview.js';

/**
 * D-123 — the shared-media panel and search-in-conversation, two more reads of
 * `chat.messages`. In a file of their own, not in `message-repository.ts`:
 * they share no code with the write path, and the two change for different
 * reasons.
 *
 * Both are the history read (`historyBefore`) with one more condition, and
 * both carry the same four conditions it does, plus `retracted_at is null`:
 * one conversation, not soft-deleted, `seq` above the caller's `joinedAtSeq`
 * (FR-4.3) and below the cursor, newest first.
 *
 * Indexes (migration 20260929050000):
 * - gallery → `messages_conversation_kind_seq_idx (conversation_id, kind, seq desc)`,
 *   so one kind of one conversation is a single backwards range scan;
 * - search → `messages_body_search_idx`, GIN over {@link searchVector}. The
 *   expression here must stay character-for-character the index's, or the
 *   planner cannot use it.
 */

/** Exactly the indexed expression. */
const searchVector = sql`to_tsvector('simple', chat.unaccent_immutable(coalesce(${messages.body}, '')))`;

/**
 * Why a hand-built prefix `tsquery`, and not the alternatives:
 *
 * - `plainto_tsquery` / `websearch_to_tsquery` parse the input safely but have
 *   no prefix syntax, so "tran" would find only the whole word "tran" — and a
 *   search box is typed into a few letters at a time.
 * - `ILIKE '%tran%'` finds infixes too, but no index serves a leading
 *   wildcard: every search would read every message in the conversation.
 * - `pg_trgm` would serve infixes from an index, at the cost of a much larger
 *   index and fuzzy ranking nobody asked for.
 *
 * So each term becomes `term:*` (a lexeme *starting with* it) and the terms are
 * AND-ed: "tran van" finds "Trần Văn Đức". That is served by the GIN index, and
 * a partial word matches as long as it is the start of a word. `unaccent` is
 * applied to the query as to the body, and `simple` lower-cases both.
 *
 * Building a `tsquery` string by hand is safe only because `SearchQuery.terms`
 * (domain/search-query.ts) are runs of letters, marks and digits — no
 * operator character (`& | ! ( ) : * '`) can reach here. It is still bound as
 * a parameter, never spliced into the SQL.
 */
const prefixQuery = (terms: readonly string[]): string => terms.map((term) => `${term}:*`).join(' & ');

const pageConditions = (
  conversationId: string,
  beforeSeq: number | null,
  joinedAtSeq: number,
  ceilingSeq: number | null,
): SQL | undefined =>
  and(
    eq(messages.conversationId, conversationId),
    isNull(messages.deletedAt),
    isNull(messages.retractedAt),
    gt(messages.seq, joinedAtSeq),
    // D-163: a former member reads up to the seq they left at.
    ceilingSeq === null ? undefined : lte(messages.seq, ceilingSeq),
    beforeSeq === null ? undefined : lt(messages.seq, beforeSeq),
  );

/** Exported so the integration test EXPLAINs the query that actually runs, not a copy of it. */
export const mediaPageQuery = (
  db: Database,
  conversationId: string,
  kind: GalleryKind,
  beforeSeq: number | null,
  joinedAtSeq: number,
  limit: number,
  ceilingSeq: number | null = null,
) =>
  db
    .select({
      messages,
      senderDisplayName: users.displayName,
      systemPeople: messageSystemPeopleSql,
      replyPreview: replyPreviewOf(sql`${joinedAtSeq}`),
    })
    .from(messages)
    // The sender's name in the same statement, as `historyBefore` does (T13),
    // and a system line's people (QA-5).
    .leftJoin(users, eq(users.id, messages.senderId))
    .where(
      and(
        pageConditions(conversationId, beforeSeq, joinedAtSeq, ceilingSeq),
        kind.value === 'link'
          ? // D-170: the predicate of messages_conversation_links_seq_idx, character for character.
            and(eq(messages.kind, 'text'), sql`${messages.body} ~* ${LINK_BODY_PATTERN}`)
          : eq(messages.kind, kind.value),
      ),
    )
    .orderBy(desc(messages.seq))
    .limit(limit);

/** Exported for the same reason as {@link mediaPageQuery}. */
export const searchPageQuery = (
  db: Database,
  conversationId: string,
  terms: readonly string[],
  beforeSeq: number | null,
  joinedAtSeq: number,
  limit: number,
  ceilingSeq: number | null = null,
) =>
  db
    .select({
      messages,
      senderDisplayName: users.displayName,
      systemPeople: messageSystemPeopleSql,
      replyPreview: replyPreviewOf(sql`${joinedAtSeq}`),
    })
    .from(messages)
    // The sender's name in the same statement, as `historyBefore` does (T13),
    // and a system line's people (QA-5).
    .leftJoin(users, eq(users.id, messages.senderId))
    .where(
      and(
        pageConditions(conversationId, beforeSeq, joinedAtSeq, ceilingSeq),
        sql`${searchVector} @@ to_tsquery('simple', chat.unaccent_immutable(${prefixQuery(terms)}))`,
      ),
    )
    .orderBy(desc(messages.seq))
    .limit(limit);

/** Takes `db` as an argument — never a module singleton. */
export const createConversationBrowser = (db: Database): ConversationBrowser => ({
  async mediaBefore(conversationId, kind, beforeSeq, joinedAtSeq, limit, ceilingSeq = null) {
    try {
      const rows = await mediaPageQuery(db, conversationId, kind, beforeSeq, joinedAtSeq, limit, ceilingSeq);
      return ok(
        rows.map((row) => toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview)),
      );
    } catch (error) {
      return err(toAppError('mediaBefore', error));
    }
  },

  async searchBefore(conversationId, terms, beforeSeq, joinedAtSeq, limit, ceilingSeq = null) {
    // The port's contract, kept here too: an empty tsquery is a NOTICE and a
    // match of nothing in Postgres, so skip the round trip.
    if (terms.length === 0) return ok([]);
    try {
      const rows = await searchPageQuery(
        db,
        conversationId,
        terms,
        beforeSeq,
        joinedAtSeq,
        limit,
        ceilingSeq,
      );
      return ok(
        rows.map((row) => toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview)),
      );
    } catch (error) {
      return err(toAppError('searchBefore', error));
    }
  },
});
