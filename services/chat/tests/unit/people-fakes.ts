import { ok, type AppError, type Result } from '@ott/kernel';
import type { BlockChecker, CommonGroupsReader } from '@chat/application/ports.js';

/**
 * Release #11 B3 fakes, in their own file so `fakes.ts` — edited by every
 * release — is not.
 */

/** Directed blocks, answered symmetrically, like the real read of `identity.blocks`. */
export class FakeBlockChecker implements BlockChecker {
  private readonly blocks = new Set<string>();

  block(blockerId: string, blockedId: string): this {
    this.blocks.add(`${blockerId}:${blockedId}`);
    return this;
  }

  async blockedBetween(a: string, b: string): Promise<Result<boolean, AppError>> {
    return ok(this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`));
  }
}

/** Answers from a fixed id list per unordered pair. */
export class FakeCommonGroupsReader implements CommonGroupsReader {
  private readonly byPair = new Map<string, ReadonlySet<string>>();

  seed(a: string, b: string, groupIds: readonly string[]): this {
    this.byPair.set([a, b].sort().join(':'), new Set(groupIds));
    return this;
  }

  async groupIdsInCommon(
    userId: string,
    otherUserId: string,
  ): Promise<Result<ReadonlySet<string>, AppError>> {
    return ok(this.byPair.get([userId, otherUserId].sort().join(':')) ?? new Set());
  }
}
