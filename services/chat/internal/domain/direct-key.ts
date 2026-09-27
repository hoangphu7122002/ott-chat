/**
 * The normalised key that makes a direct conversation unique per pair
 * (GLOSSARY.md "Conversation"): `least(a,b):greatest(a,b)`, so (An,Bình) and
 * (Bình,An) collide onto the same key regardless of who opened it first.
 * Enforced here because the database no longer checks it (D-105 area).
 */
export const directKeyFor = (userAId: string, userBId: string): string => {
  const [least, greatest] = [userAId, userBId].sort();
  return `${least}:${greatest}`;
};

/**
 * Who the other person in a direct conversation is, read back off its key —
 * no I/O, because the key *is* the pair. `null` when `userId` is not one of
 * the two (the caller is never shown a peer they are not paired with).
 */
export const peerOf = (directKey: string, userId: string): string | null => {
  const [a, b] = directKey.split(':');
  if (a === undefined || b === undefined) return null;
  if (a === userId) return b;
  if (b === userId) return a;
  return null;
};
