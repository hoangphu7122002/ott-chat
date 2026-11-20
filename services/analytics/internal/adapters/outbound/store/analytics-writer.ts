import { sql, type SQL } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import { dayOf, hourOf } from '@analytics/domain/day.js';
import {
  messageIncrements,
  reactionIncrements,
  type UserActivityIncrements,
} from '@analytics/domain/message-facts.js';
import type { AnalyticsWriter, RolledUpEvent } from '@analytics/application/ports.js';
import { HANDLER } from '@analytics/application/ports.js';
import { syncConversationMembers, type Tx } from './conversation-members.js';
import {
  dailyConversationActivity,
  dailyMembershipChurn,
  dailyReactions,
  dailyUserActivity,
  dailyUserConversationActivity,
  processedEvents,
} from './schema.js';

/** `daily_user_activity`'s UTC hour-of-day columns, index = hour. */
const HOUR_COLUMNS = [
  'h00',
  'h01',
  'h02',
  'h03',
  'h04',
  'h05',
  'h06',
  'h07',
  'h08',
  'h09',
  'h10',
  'h11',
  'h12',
  'h13',
  'h14',
  'h15',
  'h16',
  'h17',
  'h18',
  'h19',
  'h20',
  'h21',
  'h22',
  'h23',
] as const;

/** The counter columns an increment can add to (the hour columns are handled by `hour`). */
const COUNTER_COLUMNS = [
  'messagesSent',
  'textCount',
  'imageCount',
  'videoCount',
  'documentCount',
  'audioCount',
  'pollCount',
  'reactionsGiven',
  'replyCount',
  'forwardCount',
  'mentionCount',
  'mediaBytes',
] as const satisfies readonly (keyof UserActivityIncrements)[];

type CounterColumn = (typeof COUNTER_COLUMNS)[number];

/**
 * One upsert on the sender's `(day, user)` row for everything an event adds to
 * it — the kind count, replies, forwards, mentions, media bytes and the hour
 * bucket included (D-150). Only the counters that are non-zero appear in the
 * statement, and there is exactly one statement per event, however many
 * figures it feeds: that is how the richer statistics cost no extra writes.
 */
const bumpUserActivity = async (
  tx: Tx,
  day: string,
  userId: string,
  increments: UserActivityIncrements,
): Promise<void> => {
  const values: typeof dailyUserActivity.$inferInsert = { day, userId };
  const set: Partial<Record<CounterColumn | (typeof HOUR_COLUMNS)[number], SQL>> = {};
  for (const column of COUNTER_COLUMNS) {
    const amount = increments[column];
    if (amount > 0) {
      values[column] = amount;
      set[column] = sql`${dailyUserActivity[column]} + ${amount}`;
    }
  }
  const hourColumn = increments.hour === null ? undefined : HOUR_COLUMNS[increments.hour];
  if (hourColumn !== undefined) {
    values[hourColumn] = 1;
    set[hourColumn] = sql`${dailyUserActivity[hourColumn]} + 1`;
  }
  await tx
    .insert(dailyUserActivity)
    .values(values)
    .onConflictDoUpdate({
      target: [dailyUserActivity.day, dailyUserActivity.userId],
      set: { ...set, updatedAt: sql`now()` },
    });
};

/**
 * The claim and every increment an event implies run inside **one**
 * `db.transaction`, which is what makes `apply` a single atomic step rather
 * than the claim-then-write sequence `ports.ts` warns against: if any
 * statement here throws, Postgres rolls the whole transaction back —
 * including the claim insert — so a redelivered event is retried in full
 * rather than seen as `'duplicate'` with one of its effects missing.
 */
export const createAnalyticsWriter = (db: Database): AnalyticsWriter => ({
  async apply(event: RolledUpEvent): Promise<Result<'applied' | 'duplicate', AppError>> {
    try {
      return await db.transaction(async (tx) => {
        const claimed = await tx
          .insert(processedEvents)
          .values({ eventId: event.eventId, handler: HANDLER })
          .onConflictDoNothing()
          .returning({ eventId: processedEvents.eventId });
        if (claimed.length === 0) return ok('duplicate' as const);

        const day = dayOf(event.occurredAt);

        if (event.type === 'MessageSent') {
          // Who is in the conversation, for every message including a system one
          // (the join/leave message is where a change first shows). One PK read
          // when nothing changed.
          if (event.memberIds !== undefined) {
            await syncConversationMembers(tx, event.conversationId, event.memberIds, event.occurredAt);
          }

          if (event.kind === 'system') {
            // A group change, not something a user sent: no message counted
            // (D-121), only who joined and left (D-150).
            const change = event.facts?.membership;
            if (change !== null && change !== undefined) {
              await tx
                .insert(dailyMembershipChurn)
                .values({ day, membersJoined: change.joined, membersLeft: change.left })
                .onConflictDoUpdate({
                  target: dailyMembershipChurn.day,
                  set: {
                    membersJoined: sql`${dailyMembershipChurn.membersJoined} + ${change.joined}`,
                    membersLeft: sql`${dailyMembershipChurn.membersLeft} + ${change.left}`,
                    updatedAt: sql`now()`,
                  },
                });
            }
            return ok('applied' as const);
          }

          await bumpUserActivity(
            tx,
            day,
            event.senderId,
            messageIncrements(event.kind, event.facts, hourOf(event.occurredAt)),
          );
          // FR-6.4, same transaction as the bump above — the claim already
          // taken this call covers this write too, so a replay leaves this
          // table unchanged exactly the way ports.ts requires (FR-6.7).
          await tx
            .insert(dailyConversationActivity)
            .values({ day, conversationId: event.conversationId, messagesSent: 1 })
            .onConflictDoUpdate({
              target: [dailyConversationActivity.day, dailyConversationActivity.conversationId],
              set: {
                messagesSent: sql`${dailyConversationActivity.messagesSent} + 1`,
                updatedAt: sql`now()`,
              },
            });
          // D-150 — "my top conversations", and the sent half of "received".
          await tx
            .insert(dailyUserConversationActivity)
            .values({ userId: event.senderId, day, conversationId: event.conversationId, messagesSent: 1 })
            .onConflictDoUpdate({
              target: [
                dailyUserConversationActivity.userId,
                dailyUserConversationActivity.day,
                dailyUserConversationActivity.conversationId,
              ],
              set: {
                messagesSent: sql`${dailyUserConversationActivity.messagesSent} + 1`,
                updatedAt: sql`now()`,
              },
            });
        } else if (event.type === 'ReactionAdded') {
          // `ReactionRemoved` deliberately falls through both branches and
          // touches nothing. FR-6.5 counts reactions given; taking one back
          // is not one, and counting it produced a `daily_reactions` row keyed
          // on the empty string in dev (release #8 found three).
          await bumpUserActivity(tx, day, event.reactorId, reactionIncrements());
          await tx
            .insert(dailyReactions)
            .values({ day, reaction: event.reaction, count: 1 })
            .onConflictDoUpdate({
              target: [dailyReactions.day, dailyReactions.reaction],
              set: { count: sql`${dailyReactions.count} + 1`, updatedAt: sql`now()` },
            });
        }

        return ok('applied' as const);
      });
    } catch (error) {
      return err(toAppError('apply', error));
    }
  },
});
