import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { dayOf } from '@analytics/domain/day.js';
import type { DailyCount } from '@analytics/domain/daily-series.js';
import { contentCountColumnFor, type ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type {
  AnalyticsWriter,
  ContentKindCount,
  ReactionCount,
  StatisticsReader,
  TopGroup,
} from '@analytics/application/ports.js';

interface UserActivityRow extends Record<ContentCountColumn, number> {
  messagesSent: number;
  reactionsGiven: number;
}

const emptyRow = (): UserActivityRow => ({
  messagesSent: 0,
  reactionsGiven: 0,
  textCount: 0,
  imageCount: 0,
  videoCount: 0,
  documentCount: 0,
});

/**
 * Hand-written in-memory fake modelling the real contract: `apply` claims a
 * `(eventId, handler)` pair and performs every increment the event implies as
 * one atomic step — a replay claims nothing and touches no counter (FR-6.7).
 */
export class FakeAnalyticsWriter implements AnalyticsWriter {
  private readonly claimed = new Set<string>();
  readonly userActivity = new Map<string, UserActivityRow>();
  readonly reactionCounts = new Map<string, number>();

  async apply(event: ChatEvent): Promise<Result<'applied' | 'duplicate', AppError>> {
    const key = `${event.eventId}:analytics`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);

    const day = dayOf(event.occurredAt);

    if (event.type === 'MessageSent') {
      const column = contentCountColumnFor(event.kind);
      const row = this.userActivity.get(this.userKey(day, event.senderId)) ?? emptyRow();
      row.messagesSent += 1;
      row[column] += 1;
      this.userActivity.set(this.userKey(day, event.senderId), row);
    } else {
      const row = this.userActivity.get(this.userKey(day, event.reactorId)) ?? emptyRow();
      row.reactionsGiven += 1;
      this.userActivity.set(this.userKey(day, event.reactorId), row);

      const reactionKey = `${day}:${event.reaction}`;
      this.reactionCounts.set(reactionKey, (this.reactionCounts.get(reactionKey) ?? 0) + 1);
    }

    return ok('applied');
  }

  private userKey(day: string, userId: string): string {
    return `${day}:${userId}`;
  }
}

/**
 * Hand-written in-memory fake for the whole `StatisticsReader` (ports.ts).
 * Each figure's canned rows are set on the instance before a test calls the
 * use case above it — no query logic lives here, that is the repositories'
 * job, proven separately against a real database. Setting `error` makes every
 * method fail, which is how a test proves a reader error propagates as a
 * `Result` failure rather than being swallowed.
 *
 * **Every method is implemented, including the ones a given ticket does not
 * exercise.** T1 and T2 each shipped a fake covering only their own figures —
 * T1's threw from `topGroups`, T2's returned an empty series from the other
 * five — and the two collided on merge. A fake for a six-method port that
 * models three of them is a fake that has to be rewritten by whoever lands
 * second, so this one models all six and nobody owns it.
 */
export class FakeStatisticsReader implements StatisticsReader {
  messagesPerDayRows: readonly DailyCount[] = [];
  dailyActiveUsersRows: readonly DailyCount[] = [];
  byKindRows: readonly ContentKindCount[] = [];
  reactionCountsRows: readonly ReactionCount[] = [];
  registrationsPerDayRows: readonly DailyCount[] = [];
  groups: readonly TopGroup[] = [];
  error: AppError | undefined;

  /** What `topGroups` was last asked for — the range and limit reach the reader unchanged (FR-6.4). */
  lastTopGroupsCall: { range: StatisticsRange; limit: number } | undefined;

  async messagesPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return this.error === undefined ? ok(this.messagesPerDayRows) : err(this.error);
  }

  async dailyActiveUsers(): Promise<Result<readonly DailyCount[], AppError>> {
    return this.error === undefined ? ok(this.dailyActiveUsersRows) : err(this.error);
  }

  async byKind(): Promise<Result<readonly ContentKindCount[], AppError>> {
    return this.error === undefined ? ok(this.byKindRows) : err(this.error);
  }

  async reactionCounts(): Promise<Result<readonly ReactionCount[], AppError>> {
    return this.error === undefined ? ok(this.reactionCountsRows) : err(this.error);
  }

  async registrationsPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return this.error === undefined ? ok(this.registrationsPerDayRows) : err(this.error);
  }

  async topGroups(range: StatisticsRange, limit: number): Promise<Result<readonly TopGroup[], AppError>> {
    this.lastTopGroupsCall = { range, limit };
    return this.error === undefined ? ok(this.groups) : err(this.error);
  }
}
