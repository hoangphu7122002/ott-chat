/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface MemberDto {
  readonly userId: string;
  readonly role: 'owner' | 'member';
  /** The `seq` this member's history starts from (FR-2.3, FR-4.3). */
  readonly joinedAtSeq: number;
}

/** `POST /api/v1/conversations/:id/members` — owner only (FR-2.3). */
export interface AddMemberRequest {
  readonly userId: string;
}
