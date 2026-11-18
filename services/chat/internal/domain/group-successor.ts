/**
 * FR-2.5, FR-1.12 (D-147) — a group whose owner deletes their account does not
 * die with them while anyone else is in it. Ownership passes to the member who
 * has been there longest; two who joined at the same instant are told apart by
 * id, so the answer never depends on the order a query happened to return.
 *
 * A group with nobody else in it has no successor (`null`) and is closed.
 */
export interface MemberSince {
  readonly userId: string;
  readonly joinedAt: Date;
}

export const chooseSuccessor = (candidates: readonly MemberSince[], leavingUserId: string): string | null => {
  let best: MemberSince | null = null;
  for (const candidate of candidates) {
    if (candidate.userId === leavingUserId) continue;
    if (
      best === null ||
      candidate.joinedAt.getTime() < best.joinedAt.getTime() ||
      (candidate.joinedAt.getTime() === best.joinedAt.getTime() && candidate.userId < best.userId)
    ) {
      best = candidate;
    }
  }
  return best === null ? null : best.userId;
};
