import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * A profile cover (FR-1.3, D-167): an absolute `https:` (or `http:`, for the
 * local stack) URL, or `null` to remove it. The image itself never passes
 * through here — this is only where to find it (AGENTS rule 10). The same rule
 * as {@link import('./avatar-url.js').AvatarUrl}, stated again with its own
 * words so an error says `cover`.
 */
export interface CoverUrl {
  readonly url: string | null;
}

const MAX_LENGTH = 2048;

export const createCoverUrl = (input: string | null): Result<CoverUrl, AppError> => {
  if (input === null) return ok({ url: null });
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LENGTH) {
    return err(invalid(`cover must be a URL of 1-${MAX_LENGTH} characters`));
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return err(invalid('cover must be an absolute URL'));
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return err(invalid('cover must be an http(s) URL'));
  }
  return ok({ url: trimmed });
};
