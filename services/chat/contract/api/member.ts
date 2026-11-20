/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface MemberDto {
  readonly userId: string;
  readonly role: 'owner' | 'member';
  /** The `seq` this member's history starts from (FR-2.3, FR-4.3). */
  readonly joinedAtSeq: number;

  /**
   * How far this member has read (FR-3.7, FR-9.2). A high-water mark, so
   * "seen by N" is a count over this field across the members — never a
   * separate table, and never a field on each message.
   *
   * Carried for every member, including the caller: a client that has just
   * reconnected needs its *own* mark back from the server rather than
   * assuming the gap was empty (FR-3.6).
   */
  readonly lastReadSeq: number;

  /**
   * How far this member's device has **stored** what was sent (FR-3.7, D-165):
   * a high-water mark like `lastReadSeq`, and never below it — reading a
   * message lifts delivery to at least that `seq`. "Delivered" under the
   * sender's newest message is a comparison of this field with the message's
   * `seq`. A cursor carries no per-message time, so nothing here can say *when*.
   */
  readonly lastDeliveredSeq: number;

  /**
   * The name this member goes by **now** (FR-1.3), read from
   * `identity.profiles` in the same statement (T10) rather than snapshotted
   * into chat (D-102) — so a rename shows in every conversation at once. This
   * is what a group thread labels a run of messages with, and what an avatar
   * draws its initials from: `userId` is a UUID, and a UUID on screen is the
   * defect, not the fallback.
   *
   * `null` only when no profile row exists for the id at all, which in
   * production means a membership was written for a user identity never knew.
   * A **soft-deleted** profile still resolves and still carries its name: the
   * soft delete is what keeps the reference resolvable (AGENTS rule 6), so a
   * client must treat `null` as "genuinely unknown", not as "deleted".
   */
  readonly displayName: string | null;

  /**
   * Their profile picture (FR-1.3, D-122), read in the same statement as
   * `displayName`. `null` when they have none. Carried in `formerMembers`
   * too, so a departed member's messages keep their face. Optional on the
   * wire so a response from before release #11 still parses.
   */
  readonly avatarUrl?: string | null;

  /**
   * FR-3.9, D-173. `true` when this member's read position is **withheld from
   * you** — they turned "Show read receipts" off, or you did — and `lastReadSeq`
   * is then `0` and means nothing. A client leaves such a member out of "Seen by
   * N" and the group's Seen minimum (it would otherwise wait forever); their
   * delivery (`lastDeliveredSeq`) is still real. Absent means `false`. Never `true`
   * for yourself.
   */
  readonly readHidden?: boolean;
}

/** `GET /api/v1/conversations/:id/members` — members only. */
export interface MemberPageDto {
  /**
   * Who is in this conversation **now**. Count from this and nothing else:
   * "N members" and "seen by N" are both counts over these rows (FR-3.7).
   */
  readonly items: readonly MemberDto[];

  /**
   * **Everyone who was ever a member and is not now** (D-121): left, removed
   * by the owner, or added and then removed — all the same soft-deleted row.
   * Someone removed and later re-added is a member again and is in `items`
   * only. Carried **only so that a message they sent, or a system line about
   * them (`member_removed`), still has a name** (T10). Leaving is a soft delete and the
   * messages a member sent stay (GLOSSARY "Member"), so a thread that resolves
   * sender names from `items` alone would drop back to a UUID — or to nothing —
   * the moment somebody leaves.
   *
   * Never counted, never in "seen by N", never offered as somebody to message.
   * A client builds one `userId -> displayName` lookup from `items` and this
   * together, and everything else from `items`.
   *
   * `lastReadSeq` and `joinedAtSeq` are whatever they were when the member
   * left; they are history, not live read state.
   */
  readonly formerMembers: readonly MemberDto[];
}

/** `POST /api/v1/conversations/:id/members` — owner only (FR-2.3). */
export interface AddMemberRequest {
  readonly userId: string;
}
