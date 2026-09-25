/**
 * The calendar day an event rolls up to (FR-6). `occurredAt` is the envelope
 * field this reads — when the thing happened, never when a consumer sees it
 * (the queue may have been backed up). Publishers mint `occurredAt` with
 * `Date#toISOString`, which is always UTC, so slicing the first ten
 * characters is the day, with no timezone arithmetic to get wrong.
 */
export const dayOf = (occurredAt: string): string => occurredAt.slice(0, 10);
