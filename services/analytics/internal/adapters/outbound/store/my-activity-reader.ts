import { and, eq, gte, lte } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { MyActivity, StatisticsReader } from '@analytics/application/ports.js';
import { dailyUserActivity } from './schema.js';

/**
 * `myActivity` (D-124, release #12 ticket S1) — the caller's own rows in
 * `daily_user_activity`, and nothing else's: `where user_id = $1 and day
 * between …`, the same table `statistics-repository.ts` reads, filtered to
 * one user instead of summed across every user. This is what makes the two
 * routes answer differently from the same table — `messagesPerDay`
 * (`SUM … GROUP BY day`, D-118) never touches `user_id`, this always does.
 *
 * `Pick<StatisticsReader, 'myActivity'>`, same reasoning as
 * `statistics-reader.ts` and `top-groups-reader.ts`: this file is one method
 * of six, and `adapters/outbound/store/statistics.ts` assembles the whole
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
          reactionsGiven: dailyUserActivity.reactionsGiven,
        })
        .from(dailyUserActivity)
        .where(where);

      const messagesPerDay = rows
        .filter((row) => row.messagesSent > 0)
        .map((row) => ({ day: row.day, count: row.messagesSent }));

      const totals = rows.reduce(
        (acc, row) => ({
          text: acc.text + row.textCount,
          image: acc.image + row.imageCount,
          video: acc.video + row.videoCount,
          document: acc.document + row.documentCount,
          reaction: acc.reaction + row.reactionsGiven,
          messagesSent: acc.messagesSent + row.messagesSent,
          reactionsGiven: acc.reactionsGiven + row.reactionsGiven,
          activeDays: acc.activeDays + (row.messagesSent > 0 || row.reactionsGiven > 0 ? 1 : 0),
        }),
        {
          text: 0,
          image: 0,
          video: 0,
          document: 0,
          reaction: 0,
          messagesSent: 0,
          reactionsGiven: 0,
          activeDays: 0,
        },
      );

      return ok({
        messagesPerDay,
        kinds: [
          { kind: 'text', count: totals.text },
          { kind: 'image', count: totals.image },
          { kind: 'video', count: totals.video },
          { kind: 'document', count: totals.document },
          { kind: 'reaction', count: totals.reaction },
        ],
        totals: {
          messagesSent: totals.messagesSent,
          reactionsGiven: totals.reactionsGiven,
          activeDays: totals.activeDays,
        },
      });
    } catch (error) {
      return err(toAppError('myActivity', error));
    }
  },
});
