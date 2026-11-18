import type { MentionDto } from '@chat/contract/api/message';
import type { ChatMessage } from './types';

/**
 * @mentions in the composer and in the bubble (FR-5.13). Pure, like the rest of
 * `model/`: the composer and the bubble draw what this decides.
 *
 * **The offsets are the contract.** A mention is `{ userId, start, length }`
 * into `body` in UTF-16 code units, stored as the sender picked it. The server
 * checks only that each range sits inside the body on an `@`; it cannot know
 * the name was right, so this file is what keeps "the text says @An" and "the
 * mention names An's id" the same fact.
 */

/** Who the picker may offer. Built from the open conversation's live members, not from the sender. */
export interface MentionCandidate {
  readonly userId: string;
  readonly displayName: string;
  readonly avatarUrl?: string | null;
}

/** A person chosen from the picker, not yet tied to a place in the text. */
export interface PickedMention {
  readonly userId: string;
  /** What follows the `@` in the inserted token. */
  readonly name: string;
}

/** An `@` the caret is inside, and what has been typed after it. */
export interface MentionQuery {
  /** Index of the `@` in the text. */
  readonly start: number;
  /** What follows it up to the caret: `''` straight after typing `@`. */
  readonly query: string;
}

/** A name longer than this after an `@` is a sentence, not a search — the picker closes. */
const MAX_QUERY_CHARS = 30;

/**
 * The `@` the caret is currently completing, or `null` when it is completing
 * none — which is what closes the picker.
 *
 * Three things make an `@` a trigger, and each exists because the opposite is a
 * real annoyance: it must **start a word** (`a@b.com` is an email, not a
 * mention); what follows it up to the caret must **not start with a space** (a
 * lone `@ ` is just an @); and it must stay **on one line and short** (a name
 * does not run across a paragraph). Spaces *inside* the query are allowed,
 * because Vietnamese names have them.
 */
export function activeMentionQuery(text: string, caret: number): MentionQuery | null {
  const upTo = text.slice(0, caret);
  const at = upTo.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && !/\s/.test(upTo.charAt(at - 1))) return null;

  const query = upTo.slice(at + 1);
  if (query.length > MAX_QUERY_CHARS || /[\n@]/.test(query) || /^\s/.test(query)) return null;
  return { start: at, query };
}

/** Lower-case, accent-free, and with `đ` as `d`: "bình" matches "Binh" and "đức" matches "duc". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

/**
 * Who the picker lists for `query`: members whose name — or any word in it —
 * starts with what was typed, name-first matches ahead of mid-name ones, then
 * alphabetical. Everyone (up to `limit`) for an empty query. Never the caller:
 * mentioning yourself is refused by the server and pointless to offer.
 */
export function filterCandidates(
  candidates: readonly MentionCandidate[],
  query: string,
  selfId: string | null,
  limit = 8,
): readonly MentionCandidate[] {
  const needle = fold(query.trim());
  const ranked: { candidate: MentionCandidate; rank: number; folded: string }[] = [];
  for (const candidate of candidates) {
    if (candidate.userId === selfId) continue;
    const folded = fold(candidate.displayName);
    let rank: number;
    if (needle === '') rank = 0;
    else if (folded.startsWith(needle)) rank = 0;
    else if (folded.split(/\s+/).some((word) => word.startsWith(needle))) rank = 1;
    else continue;
    ranked.push({ candidate, rank, folded });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.folded.localeCompare(b.folded));
  return ranked.slice(0, limit).map((entry) => entry.candidate);
}

/**
 * Replaces the half-typed `@que` with `@Name ` and says where the caret goes
 * (after the trailing space, so the next word can be typed at once) and which
 * person was picked.
 */
export function insertMention(
  text: string,
  caret: number,
  query: MentionQuery,
  candidate: MentionCandidate,
): { readonly text: string; readonly caret: number; readonly picked: PickedMention } {
  const name = candidate.displayName.trim();
  const token = `@${name} `;
  const next = `${text.slice(0, query.start)}${token}${text.slice(caret)}`;
  return {
    text: next,
    caret: query.start + token.length,
    picked: { userId: candidate.userId, name },
  };
}

/** A name character: what may not directly follow a token, or `@An` would claim the front of `@Anh`. */
const NAME_CHAR = /[\p{L}\p{N}_]/u;

/**
 * The mentions `text` still carries, as the server stores them — each picked
 * person tied to the `@Name` token in the **final** text.
 *
 * The composer remembers who was picked, not where: the text keeps changing
 * under the pick (typing before it, deleting it, retyping it by hand). So the
 * ranges are recomputed from the text being sent. A pick whose token is gone —
 * the user deleted or edited the name — drops out, which is right: a message
 * that no longer says `@An` does not mention An. A token typed by hand without
 * picking is not a mention either, by the same rule.
 *
 * Each pick claims the leftmost not-yet-claimed token for its name that starts
 * a word and does not run into a longer name; two picks of the same person
 * claim two tokens. Call it on the text **after** trimming — the offsets are
 * into exactly the string that is sent.
 */
export function resolveMentions(text: string, picked: readonly PickedMention[]): readonly MentionDto[] {
  const claimed: MentionDto[] = [];
  for (const pick of picked) {
    const token = `@${pick.name}`;
    let from = 0;
    for (;;) {
      const at = text.indexOf(token, from);
      if (at === -1) break;
      from = at + 1;
      const before = at === 0 ? '' : text.charAt(at - 1);
      const after = text.charAt(at + token.length);
      if (before !== '' && !/\s/.test(before)) continue;
      if (after !== '' && NAME_CHAR.test(after)) continue;
      if (claimed.some((m) => at < m.start + m.length && m.start < at + token.length)) continue;
      claimed.push({ userId: pick.userId, start: at, length: token.length });
      break;
    }
  }
  return claimed.sort((a, b) => a.start - b.start);
}

/**
 * The picks an existing message implies, for editing it: each stored range's
 * `@name` text, tied to its user. Lets the edit composer keep a mention alive
 * through an edit that leaves its token alone.
 */
export function picksFrom(
  body: string,
  mentions: readonly MentionDto[] | undefined,
): readonly PickedMention[] {
  return (mentions ?? []).flatMap((mention) => {
    const token = body.slice(mention.start, mention.start + mention.length);
    return token.startsWith('@') && token.length > 1
      ? [{ userId: mention.userId, name: token.slice(1) }]
      : [];
  });
}

/** One run of a message body for drawing: plain text, or a highlighted name. */
export type BodySegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'mention'; readonly text: string; readonly userId: string };

/**
 * The body cut at its mentions, left to right. Defensive about the ranges
 * because they came off the wire: one outside the body, overlapping an earlier
 * one, or not starting at an `@` is skipped, and the words are still drawn as
 * plain text — a bad range never hides or duplicates text.
 */
export function segmentBody(body: string, mentions: readonly MentionDto[] | undefined): BodySegment[] {
  if (mentions === undefined || mentions.length === 0)
    return body === '' ? [] : [{ kind: 'text', text: body }];
  const segments: BodySegment[] = [];
  let cursor = 0;
  for (const mention of [...mentions].sort((a, b) => a.start - b.start)) {
    const end = mention.start + mention.length;
    if (mention.start < cursor || end > body.length || mention.length < 2 || body[mention.start] !== '@') {
      continue;
    }
    if (mention.start > cursor) segments.push({ kind: 'text', text: body.slice(cursor, mention.start) });
    segments.push({ kind: 'mention', text: body.slice(mention.start, end), userId: mention.userId });
    cursor = end;
  }
  if (cursor < body.length) segments.push({ kind: 'text', text: body.slice(cursor) });
  return segments;
}

/** Whether a standing message names this user — what makes it "a mention of me" in the thread. */
export function mentionsUser(message: ChatMessage, userId: string | null): boolean {
  return (
    userId !== null &&
    message.status === 'sent' &&
    message.retractedAt === undefined &&
    (message.mentions ?? []).some((mention) => mention.userId === userId)
  );
}
