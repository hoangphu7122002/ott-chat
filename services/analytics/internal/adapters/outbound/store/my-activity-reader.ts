import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type { MyActivity, MyTopConversation, StatisticsReader } from '@analytics/application/ports.js';
import { dailyUserActivity } from './schema.js';

/** How many of the caller's busiest conversations come back. */
const TOP_CONVERSATIONS = 5;

/** `daily_user_activity`'s hour columns, index = UTC hour. */
const HOUR_COLUMNS = [
  dailyUserActivity.h00,
  dailyUserActivity.h01,
  dailyUserActivity.h02,
  dailyUserActivity.h03,
  dailyUserActivity.h04,
  dailyUserActivity.h05,
  dailyUserActivity.h06,
  dailyUserActivity.h07,
  dailyUserActivity.h08,
  dailyUserActivity.h09,
  dailyUserActivity.h10,
  dailyUserActivity.h11,
  dailyUserActivity.h12,
  dailyUserActivity.h13,
  dailyUserActivity.h14,
  dailyUserActivity.h15,
  dailyUserActivity.h16,
  dailyUserActivity.h17,
  dailyUserActivity.h18,
  dailyUserActivity.h19,
  dailyUserActivity.h20,
  dailyUserActivity.h21,
  dailyUserActivity.h22,
  dailyUserActivity.h23,
] as const;

/** A raw count row: `sum(...)` arrives as a string or number depending on the cast, so it is read through `Number`. */
interface DayTotalRow extends Record<string, unknown> {
  readonly day: string;
  readonly total: string | number;
}

const toDailyCounts = (rows: Iterable<DayTotalRow>): Map<string, number> => {
  const byDay = new Map<string, number>();
  for (const row of rows) byDay.set(row.day, Number(row.total));
  return byDay;
};

/**
 * `myActivity` (D-124, release #12 ticket S1; D-150 round 2) — the caller's own
 * figures, and nobody else's: every query below is keyed by `user_id`.
 *
 * - `daily_user_activity` rows → the day series, kind mix, totals, engagement
 *   (replies, forwards, mentions, media bytes) and the 24 hour-of-day buckets.
 * - **Received** is not stored per recipient — that would be one write per
 *   member per message. It is derived here: for each day the caller was a
 *   member of a conversation (`conversation_members`, day intervals), the
 *   conversation's total (`daily_conversation_activity`) minus what the caller
 *   sent there (`daily_user_conversation_activity`). `EXISTS` rather than a
 *   join, so a member who left and came back on one day is counted once.
 * - **Top conversations** → the caller's own per-conversation counts; a direct
 *   chat is named for the other member.
 *
 * `Pick<StatisticsReader, 'myActivity'>`, same reasoning as
 * `statistics-reader.ts` and `top-groups-reader.ts`: this file is one method
 * of the port, and `adapters/outbound/store/statistics.ts` assembles the whole
 * port so the compiler checks nothing is missing.
 */
export const createMyActivityReader = (db: Database): Pick<StatisticsReader, 'myActivity'> => ({
  async myActivity(userId: string, range: StatisticsRange): Promise<Result<MyActivity, AppError>> {
    try {
      const where = and(
        eq(dailyUserActivity.userId, userId),
        gte(dailyUserActivity.day, range.from),
        lte(dailyUserActivity.day, range.to),
      );

      const rows = await db
        .select({
          day: dailyUserActivity.day,
          messagesSent: dailyUserActivity.messagesSent,
          textCount: dailyUserActivity.textCount,
          imageCount: dailyUserActivity.imageCount,
          videoCount: dailyUserActivity.videoCount,
          documentCount: dailyUserActivity.documentCount,
          audioCount: dailyUserActivity.audioCount,
          pollCount: dailyUserActivity.pollCount,
          reactionsGiven: dailyUserActivity.reactionsGiven,
          replyCount: dailyUserActivity.replyCount,
          forwardCount: dailyUserActivity.forwardCount,
          mentionCount: dailyUserActivity.mentionCount,
          mediaBytes: dailyUserActivity.mediaBytes,
          hours: sql<number[]>`array[${sql.join([...HOUR_COLUMNS], sql`, `)}]`,
        })
        .from(dailyUserActivity)
        .where(where);

      const messagesPerDay: DailyCount[] = rows
        .filter((row) => row.messagesSent > 0)
        .map((row) => ({ day: row.day, count: row.messagesSent }));
      const mediaBytesPerDay: DailyCount[] = rows
        .filter((row) => row.mediaBytes > 0)
        .map((row) => ({ day: row.day, count: row.mediaBytes }));

      const hourOfDayUtc = Array.from({ length: 24 }, () => 0);
      const totals = rows.reduce(
        (acc, row) => {
          row.hours.forEach((count, hour) => {
            hourOfDayUtc[hour] = (hourOfDayUtc[hour] ?? 0) + Number(count);
          });
          return {
            text: acc.text + row.textCount,
            image: acc.image + row.imageCount,
            video: acc.video + row.videoCount,
            document: acc.document + row.documentCount,
            audio: acc.audio + row.audioCount,
            poll: acc.poll + row.pollCount,
            reaction: acc.reaction + row.reactionsGiven,
            messagesSent: acc.messagesSent + row.messagesSent,
            reactionsGiven: acc.reactionsGiven + row.reactionsGiven,
            activeDays: acc.activeDays + (row.messagesSent > 0 || row.reactionsGiven > 0 ? 1 : 0),
            replies: acc.replies + row.replyCount,
            forwards: acc.forwards + row.forwardCount,
            mentions: acc.mentions + row.mentionCount,
            mediaBytes: acc.mediaBytes + row.mediaBytes,
          };
        },
        {
          text: 0,
          image: 0,
          video: 0,
          document: 0,
          audio: 0,
          poll: 0,
          reaction: 0,
          messagesSent: 0,
          reactionsGiven: 0,
          activeDays: 0,
          replies: 0,
          forwards: 0,
          mentions: 0,
          mediaBytes: 0,
        },
      );

      // Both sums share one membership test, written out in each: "the caller
      // was in this conversation on this day".
      const totalInMyConversations = await db.execute<DayTotalRow>(sql`
        select c.day::text as day, sum(c.messages_sent)::float8 as total
          from (select distinct conversation_id from analytics.conversation_members
                 where user_id = ${userId}
                   and from_day <= ${range.to}::date
                   and coalesce(to_day, 'infinity'::date) >= ${range.from}::date) mine
          join analytics.daily_conversation_activity c on c.conversation_id = mine.conversation_id
         where c.day between ${range.from}::date and ${range.to}::date
           and exists (
             select 1 from analytics.conversation_members m
              where m.user_id = ${userId} and m.conversation_id = c.conversation_id
                and c.day between m.from_day and coalesce(m.to_day, 'infinity'::date))
         group by c.day`);

      const sentInMyConversations = await db.execute<DayTotalRow>(sql`
        select s.day::text as day, sum(s.messages_sent)::float8 as total
          from analytics.daily_user_conversation_activity s
         where s.user_id = ${userId}
           and s.day between ${range.from}::date and ${range.to}::date
           and exists (
             select 1 from analytics.conversation_members m
              where m.user_id = ${userId} and m.conversation_id = s.conversation_id
                and s.day between m.from_day and coalesce(m.to_day, 'infinity'::date))
         group by s.day`);

      const mine = toDailyCounts(sentInMyConversations);
      const receivedPerDay: DailyCount[] = [...toDailyCounts(totalInMyConversations)]
        .map(([day, total]): DailyCount => ({ day, count: Math.max(0, total - (mine.get(day) ?? 0)) }))
        .filter((point) => point.count > 0)
        .sort((a, b) => a.day.localeCompare(b.day));

      const top = await db.execute<{
        conversation_id: string;
        total: string | number;
        kind: string | null;
        name: string | null;
        peer: string | null;
      }>(sql`
        select t.conversation_id, t.total, c.kind, c.name,
               (select u.display_name
                  from analytics.conversation_members m
                  join analytics.users u on u.id = m.user_id
                 where m.conversation_id = t.conversation_id and m.user_id <> ${userId}
                 order by m.from_day limit 1) as peer
          from (select s.conversation_id, sum(s.messages_sent)::float8 as total
                  from analytics.daily_user_conversation_activity s
                 where s.user_id = ${userId}
                   and s.day between ${range.from}::date and ${range.to}::date
                 group by s.conversation_id) t
          left join analytics.conversations c on c.id = t.conversation_id
         where c.id is null or c.deleted_at is null
         order by t.total desc, t.conversation_id
         limit ${TOP_CONVERSATIONS}`);

      const topConversations: MyTopConversation[] = [...top].map((row) => {
        const kind = row.kind === 'direct' || row.kind === 'group' ? row.kind : 'unknown';
        return {
          conversationId: row.conversation_id,
          kind,
          name: kind === 'direct' ? row.peer : row.name,
          messageCount: Number(row.total),
        };
      });

      return ok({
        messagesPerDay,
        kinds: [
          { kind: 'text', count: totals.text },
          { kind: 'image', count: totals.image },
          { kind: 'video', count: totals.video },
          { kind: 'document', count: totals.document },
          { kind: 'audio', count: totals.audio },
          { kind: 'poll', count: totals.poll },
          { kind: 'reaction', count: totals.reaction },
        ],
        totals: {
          messagesSent: totals.messagesSent,
          reactionsGiven: totals.reactionsGiven,
          activeDays: totals.activeDays,
        },
        engagement: {
          repliesSent: totals.replies,
          forwardsSent: totals.forwards,
          mentionsMade: totals.mentions,
          mediaBytesSent: totals.mediaBytes,
        },
        mediaBytesPerDay,
        hourOfDayUtc,
        messagesReceived: receivedPerDay.reduce((sum, point) => sum + point.count, 0),
        receivedPerDay,
        topConversations,
      });
    } catch (error) {
      return err(toAppError('myActivity', error));
    }
  },
});
