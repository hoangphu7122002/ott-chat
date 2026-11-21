import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * D-193, FR-8.7 — which phone notifications a person wants. Pure: the HTTP layer parses a body into
 * a patch, the repository stores the merge, the push channel asks `wants` per recipient.
 *
 * Four **types** the person switches on or off, and one **content** option:
 *
 * - `message`  a new message in a conversation they have not muted;
 * - `mention`  someone @mentions them (FR-5.13) — outranks a *group's* mute, never a 1:1 mute
 *              (chat decides who is eligible; this only says whether they want it);
 * - `social`   a friend request they received, and being added to a group;
 * - `reaction` someone reacted to their message;
 * - `hideContent` the notification says "New message" instead of the text (applies to `message`
 *   and `mention`; a friend request or a group name is not message content).
 *
 * The defaults are the product decision: everything addressed *to* the person is on, the lowest-value
 * chatter (reactions) is off, content is shown. They live here and nowhere else — a person with no row
 * gets them, so changing one is a code change that reaches everyone who has not chosen.
 */
export type PushPreferenceType = 'message' | 'mention' | 'social' | 'reaction';

export interface PushPreferences {
  readonly message: boolean;
  readonly mention: boolean;
  readonly social: boolean;
  readonly reaction: boolean;
  readonly hideContent: boolean;
}

export const PUSH_PREFERENCE_KEYS = ['message', 'mention', 'social', 'reaction', 'hideContent'] as const;
export type PushPreferenceKey = (typeof PUSH_PREFERENCE_KEYS)[number];

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  message: true,
  mention: true,
  social: true,
  reaction: false,
  hideContent: false,
};

/** Some of the five; what `PUT` carries. At least one. */
export type PushPreferencesPatch = Partial<PushPreferences>;

export const mergePushPreferences = (
  base: PushPreferences,
  patch: PushPreferencesPatch,
): PushPreferences => ({
  message: patch.message ?? base.message,
  mention: patch.mention ?? base.mention,
  social: patch.social ?? base.social,
  reaction: patch.reaction ?? base.reaction,
  hideContent: patch.hideContent ?? base.hideContent,
});

/**
 * Parses a request body: an object with one to five of the known keys, each a boolean. An unknown key
 * is refused rather than ignored — a typo (`reactions`) would otherwise answer 200 and change nothing,
 * which reads as a setting that does not stick.
 */
export const parsePushPreferencesPatch = (raw: unknown): Result<PushPreferencesPatch, AppError> => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return err(invalid('body must be an object of notification preferences'));
  }
  const entries = Object.entries(raw);
  if (entries.length === 0) return err(invalid('at least one preference is required'));
  const patch: { -readonly [K in PushPreferenceKey]?: boolean } = {};
  for (const [key, value] of entries) {
    if (!(PUSH_PREFERENCE_KEYS as readonly string[]).includes(key)) {
      return err(invalid(`unknown preference: ${key.slice(0, 40)}`));
    }
    if (typeof value !== 'boolean') return err(invalid(`${key} must be true or false`));
    patch[key as PushPreferenceKey] = value;
  }
  return ok(patch);
};

/** Whether this person wants a push of `type`. */
export const wantsPush = (preferences: PushPreferences, type: PushPreferenceType): boolean =>
  preferences[type];
