import type { MessageKey } from '@web/shared/i18n';

/**
 * Turning what the server says into what a person reads (T28).
 *
 * `/analytics/by-kind` answers `text`, `image`, `video`, `document`,
 * `audio`, `reaction`, and `/analytics/reactions` answers `heart`, `haha`, `like` — or,
 * on this stack, `heart-01a0e446-cda7-769f-b003-b174e6227fae`. All of them are
 * **codes**: a wire vocabulary, not English, and rendering one raw beside a
 * fully translated heading is the same defect whichever language is on screen.
 *
 * The mapping is here rather than in the component so the "is this a code we
 * know" question has one answer, and so the fallback for a code we do not is
 * tested rather than eyeballed.
 */

/** Every bucket `ContentKindDto` declares. The union is closed, so this map is total. */
export const CONTENT_KIND_LABEL_KEYS = {
  text: 'stats.kind.text',
  image: 'stats.kind.image',
  video: 'stats.kind.video',
  document: 'stats.kind.document',
  audio: 'stats.kind.audio',
  poll: 'stats.kind.poll',
  reaction: 'stats.kind.reaction',
} as const satisfies Readonly<Record<string, MessageKey>>;

/**
 * The reaction codes this client has a word for.
 *
 * **The code list itself is open** (D-105, `MessageFooter.tsx`): the domain
 * accepts codes this build has never heard of, and FR-6.5 counts whatever was
 * given. So this is a lookup with a real miss case, never an exhaustive map —
 * see `describeReactionCode`.
 */
export const REACTION_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  like: 'stats.reaction.like',
  heart: 'stats.reaction.heart',
  haha: 'stats.reaction.haha',
  wow: 'stats.reaction.wow',
  sad: 'stats.reaction.sad',
  angry: 'stats.reaction.angry',
};

/** The tail kept when an unrecognised code is too long to draw. Six hex characters. */
const KEPT_CHARACTERS = 6;

/**
 * An unrecognised code, shortened so that several of them stay **different**.
 *
 * This is the concrete case T27 measured, not a hypothetical: `tests/e2e/qa`
 * writes uniquely-suffixed reaction codes so two runs cannot collide, so the
 * live rollup holds eight codes of 41 characters that share their first
 * **thirteen** —
 *
 *     heart-01a0e446-cda7-769f-b003-b174e6227fae
 *     heart-01a0e447-c638-76a8-8cc0-138715cd2c4b
 *
 * Any head-truncation renders those as eight copies of `heart-01a0e4…`, which
 * is worse than useless: it asserts they are the same thing. The information
 * that distinguishes them is at the **end**, so that is the end that is kept.
 * The whole code stays on the element's `title` and in an `sr-only` span, so
 * nothing is actually lost — T21's rule for this chart.
 */
export function shortenCode(code: string, keep: number = KEPT_CHARACTERS): string {
  return code.length <= keep + 1 ? code : `…${code.slice(-keep)}`;
}

export interface ReactionLabel {
  /** The catalogue key for a code we know; `undefined` for one we do not. */
  readonly key: MessageKey | undefined;
  /** What to draw when there is no key — short enough to fit, distinct enough to compare. */
  readonly fallback: string;
  readonly isKnown: boolean;
}

export function describeReactionCode(code: string): ReactionLabel {
  const key = REACTION_LABEL_KEYS[code];
  return { key, fallback: shortenCode(code), isKnown: key !== undefined };
}
