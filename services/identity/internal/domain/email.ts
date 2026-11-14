import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * A validated, normalised email address (FR-1.1, FR-1.2). Always lower-case —
 * two callers spelling the same address differently must resolve to the same identity.
 * Mirrored in `clients/web/src/modules/auth/model/rules.ts` and `clients/admin/src/modules/auth/model/access.ts`.
 */
export interface Email {
  readonly value: string;
}

export const EMAIL_MAX_LENGTH = 254;
export const EMAIL_LOCAL_MAX_LENGTH = 64;

const LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_PATTERN = /^(?:[a-z]{2,}|xn--[a-z0-9]+)$/;

export const isValidEmail = (input: string): boolean => {
  const normalised = input.trim().toLowerCase();
  if (normalised.length === 0 || normalised.length > EMAIL_MAX_LENGTH) return false;
  const parts = normalised.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (local === undefined || domain === undefined) return false;
  if (local.length === 0 || local.length > EMAIL_LOCAL_MAX_LENGTH) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!LOCAL_PART_PATTERN.test(local)) return false;

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!DOMAIN_LABEL_PATTERN.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return tld !== undefined && TLD_PATTERN.test(tld);
};

export const createEmail = (input: string): Result<Email, AppError> => {
  const normalised = input.trim().toLowerCase();
  if (!isValidEmail(normalised)) {
    return err(invalid(`not a valid email address: ${input}`));
  }
  return ok({ value: normalised });
};
