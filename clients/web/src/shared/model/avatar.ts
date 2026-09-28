/**
 * One avatar, for the whole client (UI redesign T17, moved here by T25).
 *
 * ## Why this file exists
 *
 * An avatar was being drawn in six places — the conversation row, the thread
 * header, the run avatar beside a message, a contact row, the profile card and
 * the shell's own rail button — and every one of them had invented its own
 * answer. Two hashes, three palettes, two seeds, two shapes and four copies of
 * `initialsOf`. On a single 390px screenshot the same person was orange `NL` in
 * the list, green `NL` in the header and blue `NT` on her own messages; the
 * signed-in user was blue `AN` in the rail and brown `AN` on her own profile.
 * Nobody decided that; six changes each solved the same problem without a
 * shared place to put the answer.
 *
 * So the *decision* lives here and the components only draw it. A caller asks
 * `personAvatar` / `groupAvatar` what to render and gets back an {@link Avatar}:
 * an image URL if there is a real one, otherwise the initials and the colour to
 * put them on, plus the shape and which glyph to fall back to. Nothing else in
 * the client may hash an id into a colour or cut a name into letters.
 *
 * ## Why `shared/model/` rather than `modules/chat/model/`
 *
 * T17 put it in `modules/chat/model/` because chat was where four of the five
 * copies were. That left the fifth — `shared/layouts/ShellLayout.tsx`'s rail
 * button — unable to reach it without `shared/` importing a feature module,
 * which inverts the layering ADR-007 §2 draws (`shared/` is what modules are
 * built *from*).
 *
 * An avatar is not a chat concept. It is what the client draws when it has to
 * put a person on screen, and `chat`, `contacts`, `profile` and the shell all
 * do that. `shared/` is the name ADR-007 §2 already gives to "used by more than
 * one module", so this is the lower layer it always belonged to — and, being
 * lower, it is reachable from the shell without any arrow pointing the wrong
 * way.
 *
 * Nothing chat-specific lives here: mapping a `ConversationDto` onto one of
 * these is `modules/chat/model/avatar.ts`'s job, so `shared/` names no
 * service's contract.
 *
 * This is a pure model module (ADR-007 §1): no React, no DOM, no fetch.
 */

/**
 * The palette. Seven tones, wide enough apart that two people in one thread
 * rarely collide, and **every one of them measured at ≥4.5:1 against the white
 * text drawn on top** (WCAG AA for normal-size text — the initials are 11–16px,
 * so the 3:1 large-text allowance does not apply):
 *
 *   #0068ff 4.75   #c4491f 4.86   #12807a 4.78   #7b53c1 5.46
 *   #c9184a 5.66   #2d6a4f 6.39   #a85f00 4.88
 *
 * These are the seven hex tones that were already in `MessageBubble`, with the
 * three that did **not** clear AA darkened until they did (#e4572e was 3.68,
 * #17a398 was 3.12, #b26700 was 4.35). The alternative palette — the eight
 * Tailwind `bg-*-500` tones from `ConversationListItem` — was dropped rather
 * than fixed: `amber-500` measures **2.15:1** on white and `emerald-500`
 * **2.54:1**, so five of the eight would have had to change value anyway, at
 * which point they are no longer Tailwind's palette and the only thing the
 * class-string form still buys is a Tailwind scanner problem (`bg-${hue}-500`
 * is never generated, so every tone has to be written out in full).
 *
 * Hex + an inline `background-color` also keeps the colour out of the class
 * string entirely, which is what lets one `<span>` serve a person and a group.
 *
 * Not tokens in `styles/index.css`: a token names a *job* ("the colour of an
 * outgoing bubble"). These name nothing — the whole point is that which one you
 * get is arbitrary and stable, not meaningful.
 */
export const AVATAR_COLORS = [
  '#0068ff',
  '#c4491f',
  '#12807a',
  '#7b53c1',
  '#c9184a',
  '#2d6a4f',
  '#a85f00',
] as const;

/**
 * Deterministic: the same seed is the same colour in every session, on every
 * device, forever, with no palette stored anywhere.
 *
 * FNV-1a with a final xor-fold, which is the version `ConversationListItem`
 * had and the reason it looks like this: the `hash * 31 + charCodeAt` the other
 * two copies used hands every UUIDv7 in one seeded batch the same tone or two
 * adjacent ones, because ids minted in the same millisecond differ only in
 * their last characters and a weak mix never carries that difference up into
 * the high bits. The xor-fold is what spreads it back out.
 */
export function avatarColor(seed: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 0x01000193);
  }
  hash = (hash ^ (hash >>> 15)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? AVATAR_COLORS[0];
}

/**
 * Up to two initials, from the first and last word — "Nguyễn Hoàng Phú" → "NP".
 * Uppercased with the Vietnamese locale so `đ` becomes `Đ` rather than falling
 * back to `D`.
 *
 * First **and last**, not the first two: "Nguyễn Thị Hoàng Phương Thảo Linh" is
 * `NL`, the way she is addressed, not `NT` — and a Vietnamese family name is
 * shared by a third of the country, so first-two initials collide constantly.
 * `MessageBubble` had the first-two version, which is why one person's own
 * messages disagreed with her own conversation row.
 *
 * Lives here rather than in `display-name.ts` because initials are only ever
 * drawn *inside an avatar* — this module is the one place that decides between
 * initials, an image and a glyph, and splitting the three across two files is
 * how the copies got made in the first place. `modules/chat/model/display-name.ts`
 * re-exports the name so its old import path still resolves.
 */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/u).filter((word) => word.length > 0);
  if (words.length === 0) return '?';
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  return `${first.slice(0, 1)}${last.slice(0, 1)}`.toLocaleUpperCase('vi-VN');
}

/**
 * A group is a soft square, a person a circle. T2 chose this deliberately: the
 * shape is what replaced the literal words `group` / `direct` in the list row,
 * so it has to hold everywhere the same conversation is drawn — the thread
 * header used to contradict it by drawing every conversation as a circle.
 */
export type AvatarShape = 'circle' | 'square';

/** Written out in full: Tailwind scans source text, so a composed class never generates. */
export const AVATAR_SHAPE_CLASS: Readonly<Record<AvatarShape, string>> = {
  circle: 'rounded-pill',
  square: 'rounded-panel',
};

/** Which silhouette stands in when there is neither an image nor a name. */
export type AvatarGlyph = 'person' | 'group';

/**
 * The `d` of the two fallback silhouettes, on a 24×24 `viewBox`, so the shape
 * itself is defined once even though each component writes its own `<svg>`
 * (each component owns its own <span>, and a shared
 * renderer component was not part of T17's five files or T25's move).
 */
export const PERSON_GLYPH_PATH =
  'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 1.8c-3.6 0-7.2 1.8-7.2 4.2V21h14.4v-3c0-2.4-3.6-4.2-7.2-4.2Z';

export const GROUP_GLYPH_PATH =
  'M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.5 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm0 1.6c-1.2 0-2.3.3-3.1.8 1.1.9 1.8 2 1.8 3.2V19H22v-2.4c0-2.2-3.3-4-6-4Zm-7.5.4c-2.8 0-5.5 1.4-5.5 3.6V19h11v-2.4c0-2.2-2.7-3.6-5.5-3.6Z';

/**
 * Everything a component needs to draw an avatar, and nothing it has to decide.
 *
 * `imageUrl` wins when it is set — a real uploaded picture always beats a
 * generated fallback. The renderer still draws the initials (or the glyph)
 * *underneath* it rather than instead of it, so a URL that 404s or whose signed
 * lifetime has expired degrades to the fallback rather than to the browser's
 * broken-image icon. That is `MessageAttachment`'s rule, applied here.
 *
 * `initials` is `null` when there is no name to take them from. Initials of the
 * fallback wording would be a worse lie than a silhouette — every unnamed
 * person in the app would be `UU` — which is T14's reasoning and is kept.
 */
export interface Avatar {
  /** A real picture, if identity has one. Draw it over the fallback, not instead of it. */
  readonly imageUrl: string | null;
  /** Up to two letters, or `null` for {@link Avatar.glyph}. */
  readonly initials: string | null;
  /** From {@link AVATAR_COLORS}, seeded by whoever/whatever this is an avatar *of*. */
  readonly color: string;
  readonly shape: AvatarShape;
  readonly glyph: AvatarGlyph;
}

function trimmedOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : null;
}

export interface PersonAvatarInput {
  /**
   * **The seed, and the whole fix.** A person is one person wherever they are
   * drawn, so the colour has to come from *them* — `senderId`,
   * `conversation.peerUserId`, `contact.contactId`, `user.id` — and never from
   * the conversation they happen to be in. Seeding a direct row on
   * `conversation.id` is exactly why Linh was one colour in the list and
   * another on her own messages: the same woman, two seeds.
   */
  readonly userId?: string | null;
  readonly displayName?: string | null;
  readonly avatarUrl?: string | null;
  /**
   * Only for a direct conversation with nobody in it yet (`peerUserId: null`),
   * where there is no person to seed from and no person to name. The colour has
   * to be *something* stable, so it is the conversation's own id.
   */
  readonly seedFallback?: string;
}

export function personAvatar(person: PersonAvatarInput): Avatar {
  const name = trimmedOrNull(person.displayName);
  return {
    imageUrl: trimmedOrNull(person.avatarUrl),
    initials: name === null ? null : initialsOf(name),
    color: avatarColor(person.userId ?? person.seedFallback ?? ''),
    shape: 'circle',
    glyph: 'person',
  };
}

export interface GroupAvatarInput {
  /** A group has no person to seed from, so it seeds from itself. */
  readonly conversationId: string;
  readonly name?: string | null;
  readonly avatarUrl?: string | null;
}

export function groupAvatar(group: GroupAvatarInput): Avatar {
  const name = trimmedOrNull(group.name);
  return {
    imageUrl: trimmedOrNull(group.avatarUrl),
    // An unnamed group gets the group silhouette, not the initials of the
    // words "Unnamed group" — otherwise every unnamed group in the list is the
    // same two letters `UG`, which says less than the silhouette does and
    // reads as a name the group does not have.
    initials: name === null ? null : initialsOf(name),
    color: avatarColor(group.conversationId),
    shape: 'square',
    glyph: 'group',
  };
}
