// Run: pnpm exec vitest run clients/web/src/stores/conversationsStore.test.ts
import { describe, expect, it } from 'vitest';
import { useConversationsStore } from './conversationsStore';

describe('conversationsStore (W-15)', () => {
  it('is not loaded before the first list arrives, so [] is not mistaken for "no conversations"', () => {
    expect(useConversationsStore.getState().loaded).toBe(false);
  });

  it('is loaded once any list arrives, including an empty one', () => {
    useConversationsStore.getState().setConversations([]);
    expect(useConversationsStore.getState().loaded).toBe(true);
  });
});
