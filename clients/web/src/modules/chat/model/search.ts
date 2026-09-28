import type { ConversationDto } from '@chat/contract/api/conversation';

/**
 * Filtering the conversation list — the whole of it, in the client (T20).
 *
 * ### Why this does not ask the server
 *
 * `GET /api/v1/conversations` takes no query parameter and returns the caller's
 * conversations **complete and unpaginated** — `listForUser` is one statement
 * with no `limit` on the outer select. So the client already holds every row a
 * search could possibly match: filtering here is not a partial answer that a
 * request would improve on, it is the same answer without the round trip.
 *
 * Adding `?q=` would mean a new request per keystroke (BRIEF: "no API calls
 * added"), a debounce, a loading state inside the list, and — to match `Hoàng`
 * from `hoang` — `unaccent`/`pg_trgm` on a column that is computed per caller
 * and joined across two schemas. The fold below is eight lines and needs no
 * extension. The day a user has thousands of conversations the list itself has
 * to paginate first, and search follows it to the server then.
 *
 * ### The fold
 *
 * A Vietnamese student types `chi le` and means `Chi Lê`, and types `do an` and
 * means `Đồ án`. NFD splits a base letter from its combining tone and vowel
 * marks, so stripping `\p{Diacritic}` turns `ê` into `e` and `ồ` into `o`.
 *
 * `đ`/`Đ` (U+0111/U+0110) is **not** a combining sequence — it is its own
 * letter, so NFD leaves it whole and the strip above does nothing to it. That
 * is a decision, not an oversight: we map it to `d` deliberately, because a
 * person typing `do an` on a keyboard without Vietnamese input expects `Đồ án`,
 * and nobody typing `d` means "not đ". The fold is one-way and used only for
 * comparison; nothing rendered goes through it.
 */
export function foldForSearch(value: string): string {
  return (
    value
      .normalize('NFD')
      // Combining tone/vowel marks: ê → e, ồ → o, ặ → a.
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      // Đ lowercases to đ, which survives NFD; see above.
      .replace(/đ/g, 'd')
  );
}

/**
 * Every string on a row that a person can read, folded and joined.
 *
 * The group's name, the peer's name and the preview line — the two lines the
 * row actually draws. The preview's sender prefix is in here too, so searching
 * a group for `binh` finds the group whose last message was `Bình: …`, which is
 * what the row shows. Fallback wordings (`Unnamed group`, `Direct message`,
 * `Unknown user`) are deliberately absent: they are this client's own words for
 * an absence, not something a user is looking for.
 */
function haystackOf(conversation: ConversationDto): string {
  return foldForSearch(
    [
      conversation.name,
      conversation.peerDisplayName,
      conversation.lastMessageSenderDisplayName,
      conversation.lastMessagePreview,
    ]
      .filter((part): part is string => part !== null && part.trim().length > 0)
      .join(' '),
  );
}

/**
 * The conversations matching `query`, in the order the server gave them.
 *
 * Tokens are AND-ed rather than matched as one substring, so `le chi` finds
 * `Chi Lê` as well as `chi le` does — a name is two or three words here and the
 * order a person types them in is not stable (`Nguyễn Hoàng Phú` is searched as
 * often by `phu nguyen`). An empty or whitespace-only query returns the list
 * untouched, by identity, so the un-filtered render is not a new array.
 */
export function filterConversations(
  conversations: readonly ConversationDto[],
  query: string,
): readonly ConversationDto[] {
  const tokens = foldForSearch(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return conversations;
  return conversations.filter((conversation) => {
    const haystack = haystackOf(conversation);
    return tokens.every((token) => haystack.includes(token));
  });
}
