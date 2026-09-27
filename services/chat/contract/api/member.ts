/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface MemberDto {
  readonly userId: string;
  /**
   * The name this member goes by now (FR-1.3), read from their profile at
   * request time — so a rename shows in every conversation at once. `null`
   * when their profile is gone.
   */
  readonly displayName: string | null;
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
}

/** `GET /api/v1/conversations/:id/members` — members only. */
export interface MemberPageDto {
  readonly items: readonly MemberDto[];
}

/** `POST /api/v1/conversations/:id/members` — owner only (FR-2.3). */
export interface AddMemberRequest {
  readonly userId: string;
}
