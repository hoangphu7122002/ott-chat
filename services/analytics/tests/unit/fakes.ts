import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { RolledUpEvent } from '@analytics/application/ports.js';
import { dayOf, hourOf } from '@analytics/domain/day.js';
import { messageIncrements } from '@analytics/domain/message-facts.js';
import { contentCountColumnFor, type ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type {
  AnalyticsWriter,
  DirectoryEvent,
  DirectoryWriter,
  ContentKindCount,
  MembershipChurnDay,
  MyActivity,
  ReactionCount,
  StatisticsReader,
  TopGroup,
  UserActivityCursor,
  UserActivityPage,
} from '@analytics/application/ports.js';

interface UserActivityRow extends Record<ContentCountColumn, number> {
  messagesSent: number;
  reactionsGiven: number;
  replyCount: number;
  forwardCount: number;
  mentionCount: number;
  mediaBytes: number;
  /** Messages sent per UTC hour, index = hour. */
  hours: number[];
}

const emptyRow = (): UserActivityRow => ({
  messagesSent: 0,
  reactionsGiven: 0,
  textCount: 0,
  imageCount: 0,
  videoCount: 0,
  documentCount: 0,
  audioCount: 0,
  pollCount: 0,
  replyCount: 0,
  forwardCount: 0,
  mentionCount: 0,
  mediaBytes: 0,
  hours: Array.from({ length: 24 }, () => 0),
});

/** A `MyActivity` with nothing in it, so a test spells out only what it is about. */
export const emptyMyActivity = (): MyActivity => ({
  messagesPerDay: [],
  kinds: [],
  totals: { messagesSent: 0, reactionsGiven: 0, activeDays: 0 },
  engagement: { repliesSent: 0, forwardsSent: 0, mentionsMade: 0, mediaBytesSent: 0 },
  mediaBytesPerDay: [],
  hourOfDayUtc: Array.from({ length: 24 }, () => 0),
  messagesReceived: 0,
  receivedPerDay: [],
  topConversations: [],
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
  /** `day:userId:conversationId` → messages sent. */
  readonly userConversation = new Map<string, number>();
  /** The member list last seen per conversation. */
  readonly members = new Map<string, string[]>();
  /** Membership churn per day. */
  readonly churn = new Map<string, { joined: number; left: number }>();

  async apply(event: RolledUpEvent): Promise<Result<'applied' | 'duplicate', AppError>> {
    const key = `${event.eventId}:analytics`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);

    const day = dayOf(event.occurredAt);

    if (event.type === 'MessageSent') {
      if (event.memberIds !== undefined) this.members.set(event.conversationId, [...event.memberIds]);
      if (event.kind === 'system') {
        // Not content (D-121): no message counted, only who joined and left (D-150).
        const change = event.facts?.membership;
        if (change !== null && change !== undefined) {
          const churn = this.churn.get(day) ?? { joined: 0, left: 0 };
          this.churn.set(day, { joined: churn.joined + change.joined, left: churn.left + change.left });
        }
        return ok('applied');
      }
      const add = messageIncrements(event.kind, event.facts, hourOf(event.occurredAt));
      const row = this.userActivity.get(this.userKey(day, event.senderId)) ?? emptyRow();
      row.messagesSent += add.messagesSent;
      row[contentCountColumnFor(event.kind)] += 1;
      row.replyCount += add.replyCount;
      row.forwardCount += add.forwardCount;
      row.mentionCount += add.mentionCount;
      row.mediaBytes += add.mediaBytes;
      if (add.hour !== null) row.hours[add.hour] = (row.hours[add.hour] ?? 0) + 1;
      this.userActivity.set(this.userKey(day, event.senderId), row);
      const perConversation = `${day}:${event.senderId}:${event.conversationId}`;
      this.userConversation.set(perConversation, (this.userConversation.get(perConversation) ?? 0) + 1);
    } else if (event.type === 'ReactionAdded') {
      const row = this.userActivity.get(this.userKey(day, event.reactorId)) ?? emptyRow();
      row.reactionsGiven += 1;
      this.userActivity.set(this.userKey(day, event.reactorId), row);

      const reactionKey = `${day}:${event.reaction}`;
      this.reactionCounts.set(reactionKey, (this.reactionCounts.get(reactionKey) ?? 0) + 1);
    }
    // `ReactionRemoved` touches nothing, same as the real writer — the fake
    // modelling that is what a test asserting it can hold onto.

    return ok('applied');
  }

  private userKey(day: string, userId: string): string {
    return `${day}:${userId}`;
  }
}

/**
 * Hand-written fake modelling the real `DirectoryWriter` contract: newest-wins
 * by `occurredAt`, 'stale' when the held snapshot is newer or equal. A user has
 * two clocks (profile, admin); a conversation has one.
 */
export class FakeDirectoryWriter implements DirectoryWriter {
  readonly profileAt = new Map<string, string>();
  readonly adminAt = new Map<string, string>();
  readonly conversationAt = new Map<string, string>();
  readonly applied: DirectoryEvent[] = [];
  error: AppError | undefined;

  async apply(event: DirectoryEvent): Promise<Result<'applied' | 'stale', AppError>> {
    if (this.error !== undefined) return err(this.error);
    const [clock, key] =
      event.type === 'ProfileChanged'
        ? ([this.profileAt, event.userId] as const)
        : event.type === 'AdminChanged'
          ? ([this.adminAt, event.userId] as const)
          : ([this.conversationAt, event.conversationId] as const);
    const held = clock.get(key);
    if (held !== undefined && Date.parse(held) >= Date.parse(event.occurredAt)) return ok('stale');
    clock.set(key, event.occurredAt);
    this.applied.push(event);
    return ok('applied');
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
  membershipChurnRows: readonly MembershipChurnDay[] = [];
  myActivityResult: MyActivity = emptyMyActivity();
  userActivityPage: UserActivityPage = { items: [], next: null };
  lastActivityByUser: { limit: number; cursor: UserActivityCursor | null } | undefined;
  error: AppError | undefined;

  /** The `userId` `myActivity` was last given, or `undefined` if it was never called. */
  lastMyActivityUserId: string | undefined;

  /**
   * Every call this fake received, in order. A test asserting that the range
   * reached the reader unchanged reads it here rather than wrapping the method
   * — three tickets each invented a different fake for this port, and two of
   * them did it because they needed to see an argument.
   */
  readonly calls: { method: string; range: StatisticsRange; limit?: number }[] = [];

  /** Kept as a named convenience because `topGroups` is the only method with a second argument. */
  get lastTopGroupsCall(): { range: StatisticsRange; limit: number } | undefined {
    const call = [...this.calls].reverse().find((c) => c.method === 'topGroups');
    return call === undefined ? undefined : { range: call.range, limit: call.limit as number };
  }

  /** The range the named method was last given, or `undefined` if it was never called. */
  lastRange(method: string): StatisticsRange | undefined {
    return [...this.calls].reverse().find((c) => c.method === method)?.range;
  }

  async messagesPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    this.calls.push({ method: 'messagesPerDay', range });
    return this.error === undefined ? ok(this.messagesPerDayRows) : err(this.error);
  }

  async dailyActiveUsers(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    this.calls.push({ method: 'dailyActiveUsers', range });
    return this.error === undefined ? ok(this.dailyActiveUsersRows) : err(this.error);
  }

  async byKind(range: StatisticsRange): Promise<Result<readonly ContentKindCount[], AppError>> {
    this.calls.push({ method: 'byKind', range });
    return this.error === undefined ? ok(this.byKindRows) : err(this.error);
  }

  async reactionCounts(range: StatisticsRange): Promise<Result<readonly ReactionCount[], AppError>> {
    this.calls.push({ method: 'reactionCounts', range });
    return this.error === undefined ? ok(this.reactionCountsRows) : err(this.error);
  }

  async registrationsPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>> {
    this.calls.push({ method: 'registrationsPerDay', range });
    return this.error === undefined ? ok(this.registrationsPerDayRows) : err(this.error);
  }

  async topGroups(range: StatisticsRange, limit: number): Promise<Result<readonly TopGroup[], AppError>> {
    this.calls.push({ method: 'topGroups', range, limit });
    return this.error === undefined ? ok(this.groups) : err(this.error);
  }

  async membershipChurn(range: StatisticsRange): Promise<Result<readonly MembershipChurnDay[], AppError>> {
    this.calls.push({ method: 'membershipChurn', range });
    return this.error === undefined ? ok(this.membershipChurnRows) : err(this.error);
  }

  async myActivity(userId: string, range: StatisticsRange): Promise<Result<MyActivity, AppError>> {
    this.calls.push({ method: 'myActivity', range });
    this.lastMyActivityUserId = userId;
    return this.error === undefined ? ok(this.myActivityResult) : err(this.error);
  }

  async activityByUser(
    range: StatisticsRange,
    limit: number,
    cursor: UserActivityCursor | null,
  ): Promise<Result<UserActivityPage, AppError>> {
    this.calls.push({ method: 'activityByUser', range, limit });
    this.lastActivityByUser = { limit, cursor };
    return this.error === undefined ? ok(this.userActivityPage) : err(this.error);
  }
}
