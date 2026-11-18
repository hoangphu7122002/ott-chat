import type { AppError, Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ConversationChangedEvent } from '@chat/contract/events/conversation-changed.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';
import type { AdminChangedEvent } from '@identity/contract/events/admin-changed.js';
import type { ProfileChangedEvent } from '@identity/contract/events/profile-changed.js';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type { MessageKind } from '@analytics/domain/message-kind.js';

/** This consumer's own name in `public.processed_events` (D-56, FR-6.7). */
export const HANDLER = 'analytics';

/**
 * Rolls one chat event into `analytics.daily_*`, exactly once (FR-6.7).
 *
 * `apply` claims `(event.eventId, HANDLER)` in `public.processed_events`
 * (D-56) **and** performs every increment the event implies, as a single
 * unit: `'duplicate'` when the claim was already taken, `'applied'` when this
 * call did the work.
 *
 * This is one method, not "claim" plus separate per-table increments, on
 * purpose. A `ReactionAdded` touches two tables; if the claim and the two
 * increments were three independent calls, a failure between the claim and
 * the second increment would leave the event marked done with one of its two
 * effects silently missing — the claim succeeded, so a retry would see
 * `'duplicate'` and skip the write that never happened. There would be no
 * error, no failed batch item, just a total that is permanently one short.
 * A single method lets the adapter make the claim and every increment one
 * Postgres transaction: a failure partway rolls the claim back too, so a
 * retry redoes the whole event rather than silently finishing half of it.
 */
/**
 * A `MessageSent` that is content — any kind but `system`. A system message
 * (D-121) is a group change, not something a user sent, and is dropped by
 * `recordChatEvent` before it reaches the writer; this type is what makes the
 * writer unable to be handed one.
 */
export type ContentMessageSent = MessageSentEvent & { readonly kind: MessageKind };

/** Every event the writer rolls up. */
export type RolledUpEvent = Exclude<ChatEvent, MessageSentEvent> | ContentMessageSent;

export interface AnalyticsWriter {
  apply(event: RolledUpEvent): Promise<Result<'applied' | 'duplicate', AppError>>;
}

/** One content-count column's kind, plus the fifth bucket `daily_user_activity.reactions_given` covers (FR-6.3). */
/**
 * The state analytics keeps a copy of instead of reading another service's
 * tables (D-129): who a user is, whether they are an admin, what a
 * conversation is called. Every one is a full snapshot (D-130).
 */
export type DirectoryEvent = ProfileChangedEvent | AdminChangedEvent | ConversationChangedEvent;

export interface DirectoryWriter {
  /**
   * Newest-wins by `occurredAt`: `'stale'` when the copy already holds a later
   * snapshot (a duplicate, or one that arrived out of order), which is not an
   * error and must not be retried.
   */
  apply(event: DirectoryEvent): Promise<Result<'applied' | 'stale', AppError>>;
}

/**
 * D-147 — what analytics does when an account is deleted (FR-1.12). Two things,
 * both idempotent (a second run matches nothing):
 *
 * - its copy of the user (`analytics.users`) becomes "Deleted user", soft-deleted,
 *   with no email;
 * - their per-user activity rows (`daily_user_activity`) are **pseudonymised**,
 *   not removed: re-keyed to one fresh random id that maps to nobody, so the
 *   totals, the days and the number of distinct people active stay true, and
 *   nothing says who. Removing them would rewrite every historical figure.
 */
export interface AccountErasure {
  erase(userId: string, now: Date): Promise<Result<void, AppError>>;
}

/** Tells identity this service's part of a deletion is done (or has given up). */
export interface DeletionStepReporter {
  report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>>;
}

export type ContentKind = MessageKind | 'reaction';

export interface ContentKindCount {
  readonly kind: ContentKind;
  readonly count: number;
}

/** A reaction **code** (never the emoji character, GLOSSARY.md "Reaction") and its total (FR-6.5). */
export interface ReactionCount {
  readonly code: string;
  readonly count: number;
}

/** One conversation's rank for FR-6.4. `name` is a cross-schema read of `chat.conversations` (D-06). */
export interface TopGroup {
  readonly conversationId: string;
  readonly name: string;
  readonly messageCount: number;
}

/**
 * The caller's own activity (D-124, release #12 ticket S1) — read from the
 * one `daily_user_activity` row per day that `user_id` owns, never a
 * parameter. See `contract/api/statistics.ts#MyActivityDto` for what each
 * field means; this is that shape before gap-filling (`messagesPerDay` here
 * is the caller's own days-with-a-row, same "absent means no activity" rule
 * as every other day-series method on this port).
 */
export interface MyActivity {
  readonly messagesPerDay: readonly DailyCount[];
  readonly kinds: readonly ContentKindCount[];
  readonly totals: {
    readonly messagesSent: number;
    readonly reactionsGiven: number;
    readonly activeDays: number;
  };
}

/** Keyset position in the by-user ordering (messagesSent desc, userId asc): the last row of the previous page. */
export interface UserActivityCursor {
  readonly messagesSent: number;
  readonly userId: string;
}

/** One user's totals over a range (D-125). `activeDays` counts days with a message or a reaction. */
export interface UserActivity {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly messagesSent: number;
  readonly reactionsGiven: number;
  readonly activeDays: number;
}

export interface UserActivityPage {
  readonly items: readonly UserActivity[];
  /** Where the next page starts; `null` on the last page. */
  readonly next: UserActivityCursor | null;
}

/**
 * Release #8 (FR-6.1 … FR-6.6) — the read side of the six `/analytics/*`
 * routes `contract/api/statistics.ts` declares. One method per figure,
 * because the use cases behind them are thin enough that this interface
 * *is* the design (T0's own framing): get the shape of each method right and
 * T1/T2/T3 are "translate the row, call this, respond".
 *
 * Every method takes the range as `StatisticsRange` (`internal/domain/`) —
 * inclusive UTC calendar days, decided once by the seam ticket
 * (`contract/api/statistics.ts`, decision 2) — and returns exactly what its
 * table can answer with a `GROUP BY day` (or, for `topGroups`, `ORDER BY …
 * LIMIT`): no joins, no windowing (`docs/plan/release-8-statistics.md` §0).
 *
 * Day-series methods (`messagesPerDay`, `dailyActiveUsers`,
 * `registrationsPerDay`) return **only the days a row exists for** — a day
 * with no activity is absent, not zero, exactly like the tables they read
 * from. Filling the gap is `internal/domain/daily-series.ts#fillGaps`'s job,
 * called once by each use case, never duplicated here per adapter.
 *
 * `messagesPerDay` is system-wide (contract decision 3): it sums
 * `daily_user_activity.messages_sent` across every user for the day, and
 * never returns a per-user row — an adapter implementing this must not add
 * a `GROUP BY user_id` "for completeness".
 */
export interface StatisticsReader {
  /** FR-6.1. System-wide daily message total — see the interface doc above. */
  messagesPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>>;

  /** FR-6.2. Distinct users with at least one row in `daily_user_activity` that day. */
  dailyActiveUsers(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>>;

  /** FR-6.3. Totals over the whole range, not a daily series — one distribution, not thirty. */
  byKind(range: StatisticsRange): Promise<Result<readonly ContentKindCount[], AppError>>;

  /** FR-6.5. Totals by reaction code over the whole range, from `daily_reactions`. */
  reactionCounts(range: StatisticsRange): Promise<Result<readonly ReactionCount[], AppError>>;

  /** FR-6.4. Ranked descending by message count; `limit` bounds how many groups come back. */
  topGroups(range: StatisticsRange, limit: number): Promise<Result<readonly TopGroup[], AppError>>;

  /** FR-6.6. Cross-schema read of `identity.profiles.created_at` (D-06); same gap rule as the other day-series methods. */
  registrationsPerDay(range: StatisticsRange): Promise<Result<readonly DailyCount[], AppError>>;

  /** D-124 (release #12, ticket S1). `userId` is the verified caller's — the one method on this port keyed by user. */
  myActivity(userId: string, range: StatisticsRange): Promise<Result<MyActivity, AppError>>;

  /**
   * D-125 (release #13, ticket S2). Every user with activity in the range and a
   * live profile, busiest first (`messagesSent` desc, then `userId`), one page
   * of `limit` after `cursor` (`null` = first page).
   */
  activityByUser(
    range: StatisticsRange,
    limit: number,
    cursor: UserActivityCursor | null,
  ): Promise<Result<UserActivityPage, AppError>>;
}
