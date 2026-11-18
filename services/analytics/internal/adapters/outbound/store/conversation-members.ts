import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '@ott/platform/postgres';
import { dayOf } from '@analytics/domain/day.js';
import { diffMembers } from '@analytics/domain/message-facts.js';
import { conversationMembers, conversationMemberState } from './schema.js';

/** The handle `db.transaction` gives its callback — what a step that must share the writer's transaction takes. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One digest per distinct member set, whatever order the list came in. */
const digestOf = (ids: readonly string[]): string =>
  createHash('sha256')
    .update([...ids].sort().join(','))
    .digest('hex');

/**
 * Keeps `analytics.conversation_members` in step with the member list a
 * `MessageSent` carries (D-150), inside the writer's transaction.
 *
 * Cost shape, because Neon bills compute time: a message from a conversation
 * whose members have not changed costs **one primary-key read and no write** —
 * the upsert's `where` refuses when the digest is unchanged. Only a real change
 * (first sight, someone joined, someone left) loads the open rows and writes
 * the difference. Newest-wins by `occurredAt`, so a message delivered late
 * cannot roll the list back; the upsert holds the state row's lock, so two
 * messages of one conversation processed at once apply their changes in turn.
 *
 * Day-granular: a member who joins on day D counts from D, one who leaves on
 * day D counts through D. First sight of an old conversation opens every
 * member's interval on that day — "received" starts counting at deploy, like
 * every figure here.
 */
export const syncConversationMembers = async (
  tx: Tx,
  conversationId: string,
  memberIds: readonly string[],
  occurredAt: string,
): Promise<void> => {
  // An empty or unreadable list is "unknown", never "everyone left".
  const members = [...new Set(memberIds.filter((id) => UUID.test(id)))];
  if (members.length === 0) return;

  const changed = await tx
    .insert(conversationMemberState)
    .values({ conversationId, membersDigest: digestOf(members), snapshotAt: occurredAt })
    .onConflictDoUpdate({
      target: conversationMemberState.conversationId,
      set: {
        membersDigest: sql`excluded.members_digest`,
        snapshotAt: sql`excluded.snapshot_at`,
        updatedAt: sql`now()`,
      },
      setWhere: sql`${conversationMemberState.membersDigest} <> excluded.members_digest
        and ${conversationMemberState.snapshotAt} <= excluded.snapshot_at`,
    })
    .returning({ conversationId: conversationMemberState.conversationId });
  if (changed.length === 0) return;

  const day = dayOf(occurredAt);
  const open = await tx
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(and(eq(conversationMembers.conversationId, conversationId), isNull(conversationMembers.toDay)));
  const { added, removed } = diffMembers(
    open.map((row) => row.userId),
    members,
  );

  if (removed.length > 0) {
    await tx
      .update(conversationMembers)
      .set({ toDay: day })
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          isNull(conversationMembers.toDay),
          inArray(conversationMembers.userId, [...removed]),
        ),
      );
  }
  if (added.length > 0) {
    await tx
      .insert(conversationMembers)
      .values(added.map((userId) => ({ conversationId, userId, fromDay: day })))
      // Left and came back the same day: reopen that interval rather than refuse the second.
      .onConflictDoUpdate({
        target: [conversationMembers.conversationId, conversationMembers.userId, conversationMembers.fromDay],
        set: { toDay: null },
      });
  }
};
