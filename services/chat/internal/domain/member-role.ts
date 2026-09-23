import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * The member who may administer a group (rename, add, remove members) is the
 * **owner**; everyone else is a plain **member** (FR-2.7, GLOSSARY.md "Owner").
 */
export interface MemberRole {
  readonly value: 'owner' | 'member';
}

const VALUES = ['owner', 'member'] as const;
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createMemberRole = (input: string): Result<MemberRole, AppError> => {
  if (!isValue(input)) {
    return err(invalid(`member role must be one of: ${VALUES.join(', ')}`));
  }
  return ok({ value: input });
};
