import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * A group's picture (FR-2.6): an absolute `https:` (or `http:`, for the
 * local stack) URL, or `null` to clear it. The image itself never passes
 * through here — this is only where to find it (AGENTS rule 10).
 */
export interface GroupAvatar {
  readonly url: string | null;
}

const MAX_LENGTH = 2048;

export const createGroupAvatar = (input: string | null): Result<GroupAvatar, AppError> => {
  if (input === null) return ok({ url: null });
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LENGTH) {
    return err(invalid(`group avatar must be a URL of 1-${MAX_LENGTH} characters`));
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return err(invalid('group avatar must be an absolute URL'));
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return err(invalid('group avatar must be an http(s) URL'));
  }
  return ok({ url: trimmed });
};
