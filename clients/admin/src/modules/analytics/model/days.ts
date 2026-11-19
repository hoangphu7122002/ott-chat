const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD` of `date`, read as a UTC calendar day — never the reader's local day. */
function utcDayString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The `days` UTC calendar days ending at `end` (inclusive), oldest first.
 *
 * `@analytics/contract/api/statistics` mints `day` from `occurredAt.toISOString()`
 * — a UTC calendar day, never re-bucketable into a reader's timezone after the
 * fact. This generates the same kind of string so a range can be compared to
 * what the server actually returned (`fillGaps`), and every chart's x-axis
 * labels itself "UTC" rather than implying local time.
 */
export function utcDayRange(days: number, end: Date = new Date()): string[] {
  const endDay = utcDayString(end);
  const endMidnightUtc = Date.parse(`${endDay}T00:00:00.000Z`);

  return Array.from({ length: days }, (_, index) => {
    const offset = days - 1 - index;
    return utcDayString(new Date(endMidnightUtc - offset * MS_PER_DAY));
  });
}

/** The one shape every day-series DTO shares (`DailyCountDto`, without importing the contract here). */
export interface DailyPoint {
  readonly day: string;
  readonly count: number;
}

/**
 * Guarantees exactly `days` points, one per UTC calendar day, none missing.
 *
 * `@analytics/contract/api/statistics` documents that the server already does
 * this (T0 decision 1, `internal/domain/daily-series.ts#fillGaps`) — but T1/T3
 * are still 501 as this is written, and the ticket's instruction is explicit:
 * "if it does not, fill here, once, in the module's model, never in six
 * components." Doing it here regardless costs nothing when the server already
 * filled (every lookup hits, nothing is inserted) and is the only thing standing
 * between a real gap and a chart silently missing a day.
 */
export function fillGaps<T extends DailyPoint>(
  points: readonly T[],
  days: number,
  end: Date = new Date(),
): DailyPoint[] {
  const byDay = new Map(points.map((point) => [point.day, point]));

  return utcDayRange(days, end).map((day) => byDay.get(day) ?? { day, count: 0 });
}

/**
 * A `YYYY-MM-DD` UTC day, written the way the reader's language writes a date.
 *
 * ## Why this exists, and why the timezone is still said out loud
 *
 * The caption under every chart used to be `2026-08-30 – 2026-09-28 (UTC)`:
 * ISO, in a grey run-on, under a Vietnamese heading. T28 reversed the half of
 * that which was wrong — the *format* — and kept the half that was right: the
 * data genuinely is bucketed in UTC calendar days
 * (`@analytics/contract/api/statistics`, decision 2; the hour is gone by the
 * time this reads it) and the seed runs in `Asia/Ho_Chi_Minh`, so a local
 * reader's "today" and this axis's last day are not always the same day. A
 * locale-shaped date that quietly implied local time would be wrong by an
 * offset for exactly the readers this app is for.
 *
 * So: `timeZone: 'UTC'` on the formatter — without it `Intl` would re-read the
 * midnight this parses in the reader's own zone and draw the *previous* day
 * west of Greenwich — and the caption says, in words, that the days are
 * counted in UTC.
 *
 * `intlLocale` is passed in rather than read from a context: this is `model/`,
 * and a pure function is what makes the boundary testable.
 */
export function formatUtcDay(day: string, intlLocale: string, withYear = false): string {
  const formatter = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
  return formatter.format(new Date(`${day}T00:00:00.000Z`));
}

/**
 * `HH:mm` of an epoch-millisecond instant in the reader's time zone, 24-hour in
 * every language (a 12-hour clock is a third wider). Empty for "never" (`0`) or
 * a bad instant, so the caller shows nothing instead of "01:00" (BUG-011).
 */
export function clockTime(epochMs: number, locale: string): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return '';
  return new Date(epochMs).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
}
