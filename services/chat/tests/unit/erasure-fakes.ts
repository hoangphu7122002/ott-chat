import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { AccountErasureStore, DeletionStepReporter } from '@chat/application/ports.js';
import type { MemberSince } from '@chat/domain/group-successor.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';
import type { FakeConversationRepository, FakeMembershipRepository } from '@chat/tests/unit/fakes.js';

/**
 * D-147 — `AccountErasureStore` over the **same** fake conversations and
 * memberships the group-change use cases write through, so an owner transfer
 * and a leave done by `eraseAccount` are visible to the lists this fake answers
 * (and a rerun finds only what is left, as the real store does).
 *
 * `conversationIds` is the universe to search — the in-memory fakes have no
 * "every conversation" query. `joinedAt` is `<conversationId>:<userId>` → when.
 * `failOn` names one method to fail, to model the store being down.
 */
export class FakeAccountErasureStore implements AccountErasureStore {
  readonly closed: string[] = [];
  readonly calls: string[] = [];
  failOn: keyof AccountErasureStore | undefined;
  attachmentsRetracted = 0;

  constructor(
    private readonly conversations: FakeConversationRepository,
    private readonly memberships: FakeMembershipRepository,
    private readonly conversationIds: readonly string[],
    private readonly joinedAt: Readonly<Record<string, Date>> = {},
  ) {}

  private gate<T>(method: keyof AccountErasureStore, value: T): Result<T, AppError> {
    this.calls.push(method);
    return this.failOn === method ? err({ code: 'INTERNAL', message: `${method} failed` }) : ok(value);
  }

  async ownedGroups(userId: string): Promise<Result<string[], AppError>> {
    const owned: string[] = [];
    for (const id of this.conversationIds) {
      const conversation = await this.conversations.findById(id);
      const member = await this.memberships.find(id, userId);
      if (
        conversation.ok &&
        conversation.value.kind.value === 'group' &&
        conversation.value.ownerId === userId &&
        !this.closed.includes(id) &&
        member.ok &&
        member.value !== null
      ) {
        owned.push(id);
      }
    }
    return this.gate('ownedGroups', owned);
  }

  async membersSince(conversationId: string, exceptUserId: string): Promise<Result<MemberSince[], AppError>> {
    const members = await this.memberships.listMembers(conversationId);
    const live = members.ok ? members.value : [];
    return this.gate(
      'membersSince',
      live
        .filter((m) => m.userId !== exceptUserId)
        .map((m) => ({
          userId: m.userId,
          joinedAt: this.joinedAt[`${conversationId}:${m.userId}`] ?? new Date(0),
        })),
    );
  }

  async closeGroup(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>> {
    if (this.failOn !== 'closeGroup') {
      this.closed.push(conversationId);
      await this.memberships.remove(conversationId, userId, now);
    }
    return this.gate('closeGroup', undefined);
  }

  async liveGroups(userId: string): Promise<Result<string[], AppError>> {
    const groups: string[] = [];
    for (const id of this.conversationIds) {
      const conversation = await this.conversations.findById(id);
      const member = await this.memberships.find(id, userId);
      if (
        conversation.ok &&
        conversation.value.kind.value === 'group' &&
        !this.closed.includes(id) &&
        member.ok &&
        member.value !== null
      ) {
        groups.push(id);
      }
    }
    return this.gate('liveGroups', groups);
  }

  async removeMemberships(userId: string, now: Date): Promise<Result<number, AppError>> {
    let removed = 0;
    if (this.failOn !== 'removeMemberships') {
      for (const id of this.conversationIds) {
        const member = await this.memberships.find(id, userId);
        if (member.ok && member.value !== null) {
          await this.memberships.remove(id, userId, now);
          removed += 1;
        }
      }
    }
    return this.gate('removeMemberships', removed);
  }

  async retractAttachments(): Promise<Result<number, AppError>> {
    return this.gate('retractAttachments', this.attachmentsRetracted);
  }

  async removeReactions(): Promise<Result<number, AppError>> {
    return this.gate('removeReactions', 0);
  }

  async scrub(): Promise<Result<void, AppError>> {
    return this.gate('scrub', undefined);
  }
}

/** Records every report; `failWith` makes reporting itself fail, as an SNS outage would. */
export class RecordingStepReporter implements DeletionStepReporter {
  readonly reports: AccountDeletionStepReportedEvent[] = [];
  failWith: AppError | undefined;

  async report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    this.reports.push(event);
    return ok(undefined);
  }
}
