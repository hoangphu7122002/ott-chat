/**
 * "People you may know" (D-160, FR-1.15). The numbers a suggestion is bounded
 * by; the ranking itself (mutual friends, most first) is the query's.
 */

/** Most suggestions one call returns, and what it returns when `limit` is not given. */
export const SUGGESTION_LIMIT_MAX = 50;
export const SUGGESTION_LIMIT_DEFAULT = 20;

/**
 * The most of the asker's friends the suggestion walks outward from. A person
 * past this is a bot or a hub, and an unbounded friends-of-friends join is
 * exactly the query that does not stay cheap.
 */
export const MAX_FRIENDS_SCANNED = 1000;
