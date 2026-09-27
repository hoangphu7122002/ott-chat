/**
 * The wire shape of `GET /users/:userId/presence` (FR-3.4, D-10) — release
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
