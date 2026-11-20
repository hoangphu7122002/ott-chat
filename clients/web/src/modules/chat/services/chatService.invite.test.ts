import { describe, expect, it, vi } from 'vitest';
import { createMockChatService } from './chatService.mock';

/** F2 (FR-2.12, D-176): the group invite link in the mock — the server's refusals, so screens built on it branch the same way. */
const ME = 'me';
const GROUP = 'seed-group-1';

const must = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}`);
  return result.value;
};

describe('mock chat — group invite link', () => {
  it('there is no link until the owner makes one; making one returns the token, reading it never does', async () => {
    const service = createMockChatService(ME);
    expect(must(await service.getGroupInvite(GROUP)).invite).toBeNull();

    const created = must(await service.createGroupInvite(GROUP));
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{22,}$/);
    expect(created).toMatchObject({ maxUses: null, useCount: 0, usable: true });

    const shown = must(await service.getGroupInvite(GROUP));
    expect(shown.invite).toMatchObject({ useCount: 0, usable: true });
    expect(JSON.stringify(shown)).not.toContain(created.token);
  });

  it('takes terms, refuses invalid ones, and "never" is null days', async () => {
    const service = createMockChatService(ME);
    const limited = must(await service.createGroupInvite(GROUP, { expiresInDays: 1, maxUses: 3 }));
    expect(limited.maxUses).toBe(3);
    expect(new Date(limited.expiresAt!).getTime()).toBeGreaterThan(Date.now());
    expect(must(await service.createGroupInvite(GROUP, { expiresInDays: null })).expiresAt).toBeNull();
    const bad = await service.createGroupInvite(GROUP, { expiresInDays: 0 });
    expect(!bad.ok && bad.error.code).toBe('INVALID');
  });

  it('regenerating replaces the link: the old token stops resolving', async () => {
    const service = createMockChatService(ME);
    const first = must(await service.createGroupInvite(GROUP));
    const second = must(await service.createGroupInvite(GROUP));
    expect(second.token).not.toBe(first.token);
    const stale = await service.joinGroupByInvite(first.token);
    expect(!stale.ok && stale.error.code).toBe('NOT_FOUND');
  });

  it('revoking is idempotent and leaves no link', async () => {
    const service = createMockChatService(ME);
    await service.createGroupInvite(GROUP);
    expect((await service.revokeGroupInvite(GROUP)).ok).toBe(true);
    expect((await service.revokeGroupInvite(GROUP)).ok).toBe(true);
    expect(must(await service.getGroupInvite(GROUP)).invite).toBeNull();
  });

  it('one answer for every unusable link; a member opening the link is joined:false', async () => {
    const service = createMockChatService(ME);
    const made = must(await service.createGroupInvite(GROUP));
    expect(must(await service.joinGroupByInvite(made.token))).toEqual({
      conversationId: GROUP,
      joined: false,
    });

    const unknown = await service.joinGroupByInvite('Z'.repeat(32));
    const malformed = await service.joinGroupByInvite('x');
    expect(unknown).toEqual(malformed);
    expect(!unknown.ok && unknown.error.code).toBe('NOT_FOUND');
  });

  it('an expired link does not join', async () => {
    vi.useFakeTimers();
    try {
      const service = createMockChatService(ME);
      const made = must(await service.createGroupInvite(GROUP, { expiresInDays: 1 }));
      vi.setSystemTime(Date.now() + 2 * 86_400_000);
      const late = await service.joinGroupByInvite(made.token);
      expect(!late.ok && late.error.code).toBe('NOT_FOUND');
      expect(must(await service.getGroupInvite(GROUP)).invite?.usable).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
