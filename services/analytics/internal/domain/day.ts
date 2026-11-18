/**
 * The calendar day an event rolls up to (FR-6). `occurredAt` is the envelope
 * field this reads — when the thing happened, never when a consumer sees it
 * (the queue may have been backed up). Publishers mint `occurredAt` with
 * `Date#toISOString`, which is always UTC, so slicing the first ten
 * characters is the day, with no timezone arithmetic to get wrong.
 */
export const dayOf = (occurredAt: string): string => occurredAt.slice(0, 10);

/**
 * The UTC hour (0–23) an event rolls up to, for the busiest-hour figure. The
 * hour is bucketed in UTC like the day — a reader's timezone is not known at
 * ingest — and the client shifts the 24 buckets to local time when it draws
 * them. An unparseable `occurredAt` lands in hour 0 rather than throwing.
 */
export const hourOf = (occurredAt: string): number => {
  const hour = new Date(occurredAt).getUTCHours();
  return Number.isInteger(hour) ? hour : 0;
};
