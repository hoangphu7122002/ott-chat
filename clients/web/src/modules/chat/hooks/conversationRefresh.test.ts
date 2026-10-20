// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/chat/hooks/conversationRefresh.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { createConversationRefresher } from './conversationRefresh';

describe('createConversationRefresher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useConversationsStore.getState().reset();
  });
  afterEach(() => vi.useRealTimers());

  it('collapses a burst into one refetch and stores the fresh list', async () => {
    const list = [{ id: 'c1' }] as unknown as readonly ConversationDto[];
    const listConversations = vi.fn().mockResolvedValue({ ok: true, value: list });
    const refresher = createConversationRefresher({ listConversations });

    refresher.schedule();
    refresher.schedule();
    refresher.schedule();
    await vi.advanceTimersByTimeAsync(400);

    expect(listConversations).toHaveBeenCalledTimes(1);
    expect(useConversationsStore.getState().conversations).toBe(list);
  });

  it('cancel drops a pending refetch', async () => {
    const listConversations = vi.fn();
    const refresher = createConversationRefresher({ listConversations });
    refresher.schedule();
    refresher.cancel();
    await vi.advanceTimersByTimeAsync(400);
    expect(listConversations).not.toHaveBeenCalled();
  });
});
