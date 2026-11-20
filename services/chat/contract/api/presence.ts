/**
 * The wire shape of `GET /presence/:userId` (FR-3.4, D-10) — release
 * #7, T5. **Defined once and imported** (D-68, hard rule 14): the web client
 * reads this file rather than hand-shaping the same object twice.
 *
 * `online` is a verdict, not a raw timestamp: the 2-minute window FR-3.4 asks
 * for is computed once, server-side (`application/read-presence.ts`), so a
 * client never has to duplicate "how recent counts as online".
 */
export interface PresenceDto {
  readonly userId: string;
  readonly online: boolean;
}

/**
 * FR-3.4: "online" is a heartbeat within two minutes. One number, read by the single-person
 * route, by `GET /presence/friends` and by `realtime` when it checks a connection before it
 * pushes (FR-3.10), so the three can never disagree about what online means.
 */
export const PRESENCE_ONLINE_WINDOW_MS = 2 * 60 * 1000;

/**
 * `GET /presence/friends` (FR-3.10, D-181) — which of the caller's own friends are online now.
 *
 * Only ids, and only people the caller may see: accepted friends, with no block either way and
 * neither side hiding last seen / online (D-173), so "not in the list" means offline, hidden or
 * blocked and the three cannot be told apart — the same answer `GET /presence/:userId` gives.
 * Never contains anyone who is not the caller's friend.
 *
 * The answer can be up to about 75 seconds old by design (D-182): a 60 s cache of the friend
 * list and a 15 s cache of who is connected. The `PresenceFrame` on the socket is what makes a
 * change feel instant; this is the starting point and the safety net.
 */
export interface FriendsOnlineDto {
  readonly online: readonly string[];
}
