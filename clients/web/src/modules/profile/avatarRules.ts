/**
 * What the profile screen says about a photo *before* anyone picks one: which
 * types are accepted and how large the file may be (WCAG 3.3.2 — tell people
 * the constraint up front rather than refusing them after the fact).
 *
 * Derived from the same constants `checkAvatarInput` enforces
 * (`shared/upload/avatarImage.ts`), so the sentence cannot drift from the rule.
 * Pure. Not a `model/`: it is a sentence, not a client-side business rule.
 */

const TYPE_LABEL: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/gif': 'GIF',
};

const BYTES_PER_MB = 1024 * 1024;

export interface AvatarRulesText {
  /** `JPEG, PNG, WebP, GIF` */
  readonly types: string;
  /** Whole megabytes, rounded down so the sentence never promises more than the cap allows. */
  readonly size: string;
}

export function avatarRulesText(types: readonly string[], maxBytes: number): AvatarRulesText {
  const labels = types.map((type) => TYPE_LABEL[type] ?? (type.split('/')[1] ?? type).toUpperCase());
  return { types: labels.join(', '), size: String(Math.floor(maxBytes / BYTES_PER_MB)) };
}
