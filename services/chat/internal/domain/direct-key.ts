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
