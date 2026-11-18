import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';

/**
 * FR-5.12 — whether a message sent at `createdAt` may still be edited at `now`.
 *
 * The window is measured from **sending**, not from the last edit: otherwise a
 * message could be rewritten indefinitely, a week later, one small edit at a
 * time — which is the thing the window exists to prevent. The bound is
 * inclusive, so an edit landing exactly on the minute is allowed; `windowMs` is
 * passed in because how long it is, is configuration (D-149), not a rule of the
 * domain.
 */
export const checkEditWindow = (createdAt: Date, now: Date, windowMs: number): Result<void, AppError> =>
  now.getTime() - createdAt.getTime() <= windowMs
    ? ok(undefined)
    : err(forbidden('this message can no longer be edited'));
