import { describe, expect, it } from 'vitest';
import type { MessageDto } from '@chat/contract/api/message';
import { createMockChatService } from './chatService.mock';

const ME = 'me';
const DIRECT = 'seed-direct-1';
const GROUP = 'seed-group-1';

type Service = ReturnType<typeof createMockChatService>;

async function history(service: Service, id: string): Promise<MessageDto[]> {
  const page = await service.getMessages(id, null, 100);
  if (!page.ok) throw new Error('history failed');
  return [...page.value.items];
}

describe('mock chat — chat extras (D-144)', () => {
  it('forwards a message into another conversation as a new, flagged message from the caller', async () => {
    const service = createMockChatService(ME);
    const [original] = (await history(service, DIRECT)).slice(-1);
    if (original === undefined) throw new Error('no seed message');

    const forwarded = await service.forwardMessage(DIRECT, original.id, GROUP, 'client-fwd-1');
    expect(forwarded.ok).toBe(true);
    if (!forwarded.ok) return;
    expect(forwarded.value).toMatchObject({
      conversationId: GROUP,
      senderId: ME,
      body: original.body,
      forwarded: true,
    });
    expect((await history(service, GROUP)).some((m) => m.id === forwarded.value.id)).toBe(true);

    // The same clientMsgId is the same message (FR-3.8).
    const again = await service.forwardMessage(DIRECT, original.id, GROUP, 'client-fwd-1');
    expect(again.ok && again.value.id).toBe(forwarded.value.id);
  });

  it('refuses to forward into the same conversation, and a retracted message', async () => {
    const service = createMockChatService(ME);
    const mine = (await history(service, DIRECT)).find((m) => m.senderId === ME);
    if (mine === undefined) throw new Error('no own seed message');

    const same = await service.forwardMessage(DIRECT, mine.id, DIRECT, 'c1');
    expect(!same.ok && same.error.code).toBe('INVALID');

    await service.retractMessage(DIRECT, mine.id);
    const retracted = await service.forwardMessage(DIRECT, mine.id, GROUP, 'c2');
    expect(!retracted.ok && retracted.error.code).toBe('INVALID');
  });

  it('pins one message, says so in the thread, and unpins', async () => {
    const service = createMockChatService(ME);
    const [first, second] = await history(service, DIRECT).then((items) => items.slice(0, 2));
    if (first === undefined || second === undefined) throw new Error('no seed messages');

    expect(
      (await service.getPinnedMessage(DIRECT)).ok && (await service.getPinnedMessage(DIRECT)),
    ).toMatchObject({
      value: { message: null },
    });

    await service.pinMessage(DIRECT, first.id);
    await service.pinMessage(DIRECT, second.id); // replaces: one pin per conversation
    const pinned = await service.getPinnedMessage(DIRECT);
    expect(pinned.ok && pinned.value.message?.id).toBe(second.id);

    const lines = (await history(service, DIRECT)).filter((m) => m.kind === 'system');
    expect(lines.map((m) => m.system?.type)).toEqual(['message_pinned', 'message_pinned']);

    await service.unpinMessage(DIRECT);
    const cleared = await service.getPinnedMessage(DIRECT);
    expect(cleared.ok && cleared.value.message).toBeNull();
  });

  it('stops reporting a pin whose message was retracted', async () => {
    const service = createMockChatService(ME);
    const mine = (await history(service, DIRECT)).find((m) => m.senderId === ME);
    if (mine === undefined) throw new Error('no own seed message');

    await service.pinMessage(DIRECT, mine.id);
    await service.retractMessage(DIRECT, mine.id);
    const pinned = await service.getPinnedMessage(DIRECT);
    expect(pinned.ok && pinned.value.message).toBeNull();
  });

  it('pins and mutes a conversation for the caller, pinned first in the list', async () => {
    const service = createMockChatService(ME);
    const before = await service.listConversations();
    expect(before.ok && before.value.map((c) => c.id)).toEqual([DIRECT, GROUP]);

    await service.setConversationPreferences(GROUP, { pinned: true, muted: true });
    const after = await service.listConversations();
    if (!after.ok) throw new Error('list failed');
    expect(after.value.map((c) => c.id)).toEqual([GROUP, DIRECT]);
    expect(after.value[0]?.pinnedAt).toBeDefined();
    expect(after.value[0]?.mutedAt).toBeDefined();
    expect(after.value[1]).not.toHaveProperty('pinnedAt');

    await service.setConversationPreferences(GROUP, { pinned: false, muted: false });
    const cleared = await service.listConversations();
    expect(cleared.ok && cleared.value.map((c) => c.id)).toEqual([DIRECT, GROUP]);
    expect(cleared.ok && cleared.value[1]).not.toHaveProperty('mutedAt');
  });

  it('archives and marks unread per caller (FR-2.11): archive drops the pin, pinning unarchives', async () => {
    const service = createMockChatService(ME);
    await service.setConversationPreferences(GROUP, { pinned: true });
    await service.setConversationPreferences(GROUP, { archived: true, markedUnread: true });
    const archived = await service.listConversations();
    if (!archived.ok) throw new Error('list failed');
    const row = archived.value.find((c) => c.id === GROUP);
    expect(row?.archivedAt).toBeDefined();
    expect(row?.markedUnreadAt).toBeDefined();
    expect(row).not.toHaveProperty('pinnedAt');

    await service.setConversationPreferences(GROUP, { markedUnread: false });
    await service.setConversationPreferences(GROUP, { pinned: true });
    const back = await service.listConversations();
    const again = back.ok ? back.value.find((c) => c.id === GROUP) : undefined;
    expect(again).not.toHaveProperty('archivedAt');
    expect(again).not.toHaveProperty('markedUnreadAt');
    expect(again?.pinnedAt).toBeDefined();
  });

  it('serves the Links tab: live text with an http(s) URL only', async () => {
    const service = createMockChatService(ME);
    await service.sendMessage(GROUP, {
      kind: 'text',
      body: 'docs at https://example.com/a.',
      clientMsgId: 'l1',
    });
    await service.sendMessage(GROUP, { kind: 'text', body: 'no link here', clientMsgId: 'l2' });
    const page = await service.getMediaGallery(GROUP, 'link', null, 10);
    if (!page.ok) throw new Error('gallery failed');
    expect(page.value.items.map((m) => m.body)).toEqual(['docs at https://example.com/a.']);
  });

  it('deletes a conversation from the caller list only (BUG-010), and refuses an unknown one', async () => {
    const service = createMockChatService(ME);
    expect((await service.deleteConversation(GROUP)).ok).toBe(true);
    const after = await service.listConversations();
    expect(after.ok && after.value.map((c) => c.id)).toEqual([DIRECT]);

    // Idempotent.
    expect((await service.deleteConversation(GROUP)).ok).toBe(true);

    const unknown = await service.deleteConversation('nope');
    expect(!unknown.ok && unknown.error.code).toBe('NOT_FOUND');
  });

  it('refuses an empty preference change', async () => {
    const service = createMockChatService(ME);
    const result = await service.setConversationPreferences(GROUP, {});
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});
