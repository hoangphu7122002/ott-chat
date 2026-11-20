import { appError, ErrorCode, err, ok, type AppError, type Result } from '@ott/kernel';
import type {
  BlockChecker,
  CommonGroupsReader,
  FriendPresenceReader,
  FriendshipChecker,
  PresencePrivacyReader,
} from '@chat/application/ports.js';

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

/** D-173: users who turned "Show last seen / online" off, like the real read of `chat.users`. */
export class FakePresencePrivacy implements PresencePrivacyReader {
  private readonly hiding = new Set<string>();

  hide(userId: string): this {
    this.hiding.add(userId);
    return this;
  }

  async hidingPresence(userIds: readonly string[]): Promise<Result<ReadonlySet<string>, AppError>> {
    return ok(new Set(userIds.filter((id) => this.hiding.has(id))));
  }
}

/** D-159: unordered pairs who are friends, answered symmetrically, like the real read of `chat.friendships`. */
export class FakeFriendshipChecker implements FriendshipChecker {
  private readonly pairs = new Set<string>();

  befriend(a: string, b: string): this {
    this.pairs.add([a, b].sort().join(':'));
    return this;
  }

  unfriend(a: string, b: string): this {
    this.pairs.delete([a, b].sort().join(':'));
    return this;
  }

  async friendsBetween(a: string, b: string): Promise<Result<boolean, AppError>> {
    return ok(this.pairs.has([a, b].sort().join(':')));
  }
}

/**
 * FR-3.10: `eligibleFriendsOf` over a seeded list per person. It does **not** re-implement
 * block and privacy filtering — those rules are `domain/friend-presence.ts` (own unit tests) and
 * the SQL is proven against Postgres; this fake only stands for "the reader answered this".
 * `calls` counts reads, which is what the cache tests assert on.
 */
export class FakeFriendPresenceReader implements FriendPresenceReader {
  private readonly byUser = new Map<string, readonly string[]>();
  readonly calls: string[] = [];
  failing = false;

  seed(userId: string, friendIds: readonly string[]): this {
    this.byUser.set(userId, friendIds);
    return this;
  }

  async eligibleFriendsOf(userId: string): Promise<Result<string[], AppError>> {
    this.calls.push(userId);
    if (this.failing) return err(appError(ErrorCode.Internal, 'friend read failed'));
    return ok([...(this.byUser.get(userId) ?? [])]);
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
