/**
 * Time as a port, so a use case can be tested without waiting for one.
 * The real implementation lives at the composition root, never in `application`.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock that does not move unless told to. For tests. */
export const fixedClock = (at: Date): Clock => ({ now: () => at });
