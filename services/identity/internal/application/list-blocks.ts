import { ok, type AppError, type Result } from '@ott/kernel';
import type { Block } from '@identity/domain/block.js';
import type { Profile } from '@identity/domain/profile.js';
import type { BlockRepository, ProfileRepository } from './ports.js';

export interface ListedBlock {
  readonly block: Block;
  /** `null` when their profile is gone (NFR-10); the block still stands and can be lifted. */
  readonly profile: Profile | null;
}

/** D-120: who the caller has blocked, newest first. Profiles in one query. */
export const listBlocks = async (
  ports: { blocks: BlockRepository; profiles: ProfileRepository },
  input: { readonly blockerId: string },
): Promise<Result<ListedBlock[], AppError>> => {
  const blocks = await ports.blocks.list(input.blockerId);
  if (!blocks.ok) return blocks;
  if (blocks.value.length === 0) return ok([]);

  const found = await ports.profiles.findByIds(blocks.value.map((block) => block.blockedId));
  if (!found.ok) return found;
  const byId = new Map(found.value.map((profile) => [profile.id, profile]));

  return ok(blocks.value.map((block) => ({ block, profile: byId.get(block.blockedId) ?? null })));
};
