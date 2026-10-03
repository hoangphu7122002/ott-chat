/**
 * The wire shape of every `/analytics/*` route (FR-6). **Defined once and
 * imported** (D-68) — the web client (T4) reads this file rather than
 * hand-shaping the same object twice.
 *
 * This is release #8's seam ticket: every route below is declared and answers
 * 501 until the ticket named in its handler lands (T1 #58, T2 #59, T3 #60).
 * The contract exists now, before any of them, so a client can be written
 * against it and so the three decisions below are made once, here, instead of
 * once per implementing ticket:
 *
 * **1. A gap is not a zero.** `analytics.daily_*` writes no row for a day with
 * no activity, so every day-series endpoint below (`MessagesPerDayDto`,
 * `DauDto`, `RegistrationsPerDayDto`) is filled server-side —
 * `internal/domain/daily-series.ts#fillGaps` — before it reaches here. A
 * `days`-long range always returns exactly `days` points, none of them
 * missing. Deciding this once means T1 and T3 call the same function rather
 * than each re-deciding whether a hole in the data is a hole in the chart.
 *
 * **2. `day` is UTC.** `internal/domain/day.ts` mints it from
 * `occurredAt.toISOString()`, which cannot be re-bucketed into a reader's
 * timezone after the fact — the hour within the day is gone by the time this
 * reads it. Every `day` field below is a UTC calendar day, `YYYY-MM-DD`, and
 * T4's charts label their axis "UTC" rather than implying local time.
 *
 * **3. `/messages-per-day` counts everyone's, not the caller's own.** FR-6.1
 * says "per user", and the feature exists for UC-11 (`docs/requirements.md`),
 * an **Admin** viewing *system-wide* activity — not a user checking their own
 * history. Returning one row per user would let any signed-in caller read
 * every other user's message volume, which is why `MessagesPerDayDto` below
 * carries a **system-wide daily total**, summed across users, never a
 * per-user breakdown. No route in this file exposes one user's count to
 * another. This repository has no admin/role gate yet (`feature-gaps.md`) —
 * today every route here is reachable by any authenticated caller, same as
 * every other endpoint before an RBAC layer exists — but the aggregate-only
 * shape means that gap does not leak individual activity in the meantime.
 * Recorded as D-118 (`docs/decisions.md`).
 */

/**
 * The query every day-series and totals route takes: `messages-per-day`,
 * `dau`, `by-kind`, `reactions`, `registrations-per-day`. Both ends are UTC
 * `YYYY-MM-DD`, inclusive; each missing end falls back to the matching end of
 * the last 30 days. Declared once so the client cannot send a parameter the
 * server does not read (it once sent `?days=`, which four routes ignored and
 * one refused).
 */
export interface StatisticsRangeQuery {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** One UTC calendar day and the count that day rolled up to (decisions 1 and 2 above). */
export interface DailyCountDto {
  readonly day: string;
  readonly count: number;
}

/** `GET /analytics/messages-per-day` (FR-6.1). System-wide total messages sent per day — decision 3 above. */
export interface MessagesPerDayDto {
  readonly points: readonly DailyCountDto[];
}

/** `GET /analytics/dau` (FR-6.2). Distinct users with at least one activity that day. */
export interface DauDto {
  readonly points: readonly DailyCountDto[];
}

/**
 * The five buckets `FR-6.3`'s acceptance criterion asks for. `reaction` sits
 * alongside the four message kinds even though a reaction is not a content
 * type (`GLOSSARY.md`) — `daily_user_activity.reactions_given` is exactly as
 * available as the four `*_count` columns, and the requirement groups it with
 * them as one distribution.
 */
export type ContentKindDto = 'text' | 'image' | 'video' | 'document' | 'reaction';

export interface ContentKindCountDto {
  readonly kind: ContentKindDto;
  readonly count: number;
}

/** `GET /analytics/by-kind` (FR-6.3). Totals over the requested range, not a daily series — one pie, not thirty. */
export interface ByKindDto {
  readonly kinds: readonly ContentKindCountDto[];
}

/** One reaction **code** (GLOSSARY.md "Reaction" — never the character) and how many times it was given. */
export interface ReactionCountDto {
  readonly code: string;
  readonly count: number;
}

/** `GET /analytics/reactions` (FR-6.5). Totals by code over the requested range. */
export interface ReactionsDto {
  readonly reactions: readonly ReactionCountDto[];
}

/**
 * One group and its message count for the requested range (FR-6.4, T2 #59).
 * `name` is `chat.conversations`' — a cross-schema read (D-06), same pattern
 * T3 uses for `identity.profiles`.
 */
export interface TopGroupDto {
  readonly conversationId: string;
  readonly name: string;
  readonly messageCount: number;
}

/**
 * `GET /analytics/top-groups` (FR-6.4). Ranked, not paginated — a fixed
 * top-N (T2 decides N), because "most active groups" has no honest meaning
 * for a list long enough to need a cursor.
 */
export interface TopGroupsDto {
  readonly groups: readonly TopGroupDto[];
}

/**
 * `GET /analytics/registrations-per-day` (FR-6.6, T3 #60). Read from
 * `identity.profiles.created_at` (a cross-schema read, D-06) — no event, no
 * new publisher. Same day-series shape and same gap-fill decision as
 * `MessagesPerDayDto` and `DauDto` above.
 */
export interface RegistrationsPerDayDto {
  readonly points: readonly DailyCountDto[];
}

/**
 * `GET /analytics/me?from=&to=` — the **caller's own** activity, and nobody
 * else's (D-124). Read from the caller's rows in `daily_user_activity` only;
 * the user id comes from the verified token, never from the request, so there
 * is no parameter through which one user could ask for another's figures.
 *
 * - `messagesPerDay`: one point per UTC day in the range, the caller's
 *   `messages_sent` (days without activity are absent; the client fills gaps,
 *   as it does for `MessagesPerDayDto`).
 * - `kinds`: the caller's own `text/image/video/document` counts over the
 *   range, plus `reaction` from `reactions_given`, in `ContentKindDto` order.
 * - `totals.activeDays`: days in the range with any message or reaction.
 *
 * Reactions by code and "my most active groups" are not here: no per-user
 * table carries them yet (D-124 names what that would take).
 */
export interface MyActivityDto {
  readonly messagesPerDay: readonly DailyCountDto[];
  readonly kinds: readonly ContentKindCountDto[];
  readonly totals: {
    readonly messagesSent: number;
    readonly reactionsGiven: number;
    readonly activeDays: number;
  };
}

/**
 * `GET /analytics/admin/by-user?from=&to=&limit=&cursor=` — admin only (D-125):
 * each user's own activity over the range, busiest first (`messagesSent`
 * desc, then `userId`). The per-user breakdown D-118 deferred until a real
 * admin role existed. Users with no activity in the range are not listed.
 * `limit` 1–100 (default 50); `nextCursor` is opaque, `null` on the last page.
 */
export interface AdminUserActivityDto {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly messagesSent: number;
  readonly reactionsGiven: number;
  readonly activeDays: number;
}

export interface AdminUserActivityPageDto {
  readonly items: readonly AdminUserActivityDto[];
  readonly nextCursor: string | null;
}
