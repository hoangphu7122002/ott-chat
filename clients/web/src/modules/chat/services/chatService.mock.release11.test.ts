import { describe, expect, it } from 'vitest';
import type { MessageDto } from '@chat/contract/api/message';
import { createMockChatService } from './chatService.mock';

const ME = 'me';
const GROUP = 'seed-group-1';

async function history(service: ReturnType<typeof createMockChatService>, id: string): Promise<MessageDto[]> {
  const page = await service.getMessages(id, null, 100);
  if (!page.ok) throw new Error('history failed');
  return [...page.value.items];
}

describe('mock chat — release #11 groups (D-121)', () => {
  it('createGroup makes the caller owner, lists it, and writes group_created + members_added as system messages', async () => {
    const service = createMockChatService(ME);

    const created = await service.createGroup('  Team  ', ['seed-cuong', 'seed-dung', ME]);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value).toMatchObject({ kind: 'group', name: 'Team', ownerId: ME });
    expect(created.value.lastMessageSystem).toMatchObject({ type: 'members_added' });

    const list = await service.listConversations();
    expect(list.ok && list.value.some((c) => c.id === created.value.id)).toBe(true);

    const messages = await history(service, created.value.id);
    expect(messages.map((m) => m.kind)).toEqual(['system', 'system']);
    expect(messages.map((m) => m.system?.type).sort()).toEqual(['group_created', 'members_added']);

    const members = await service.listMembers(created.value.id);
    expect(members.ok && members.value.items.map((m) => m.userId).sort()).toEqual([
      'me',
      'seed-cuong',
      'seed-dung',
    ]);
  });

  it('removeMember moves the person to formerMembers only — never counted, still named', async () => {
    const service = createMockChatService(ME);

    await service.addMember(GROUP, 'seed-cuong');
    const removed = await service.removeMember(GROUP, 'seed-cuong');
    expect(removed.ok).toBe(true);

    const members = await service.listMembers(GROUP);
    if (!members.ok) throw new Error('members failed');
    expect(members.value.items.some((m) => m.userId === 'seed-cuong')).toBe(false);
    expect(members.value.formerMembers.find((m) => m.userId === 'seed-cuong')?.displayName).toBe(
      'Lê Văn Cường',
    );

    const last = (await history(service, GROUP))[0];
    expect(last?.system).toEqual({ type: 'member_removed', actorId: ME, userId: 'seed-cuong' });
  });

  it('a re-added former member is in items only', async () => {
    const service = createMockChatService(ME);

    await service.addMember(GROUP, 'seed-departed');
    const members = await service.listMembers(GROUP);
    if (!members.ok) throw new Error('members failed');
    expect(members.value.items.some((m) => m.userId === 'seed-departed')).toBe(true);
    expect(members.value.formerMembers.some((m) => m.userId === 'seed-departed')).toBe(false);
  });

  it('owner-only calls are refused once ownership is transferred; the owner cannot leave first', async () => {
    const service = createMockChatService(ME);

    const early = await service.leaveConversation(GROUP);
    expect(early.ok).toBe(false);

    expect((await service.transferOwner(GROUP, 'seed-alice')).ok).toBe(true);
    const renamed = await service.renameGroup(GROUP, 'New name');
    expect(renamed.ok || renamed.error.code).toBe('FORBIDDEN');

    expect((await service.leaveConversation(GROUP)).ok).toBe(true);
    const list = await service.listConversations();
    expect(list.ok && list.value.some((c) => c.id === GROUP)).toBe(false);
  });

  it('renameGroup changes the name and the list row', async () => {
    const service = createMockChatService(ME);

    await service.renameGroup(GROUP, 'Đồ án');
    const list = await service.listConversations();
    if (!list.ok) throw new Error('list failed');
    const row = list.value.find((c) => c.id === GROUP);
    expect(row?.name).toBe('Đồ án');
    expect(row?.lastMessageSystem).toEqual({ type: 'renamed', actorId: ME, name: 'Đồ án' });
  });

  it('group avatar: upload-url key under this group, setGroupAvatar accepts only that prefix', async () => {
    const service = createMockChatService(ME);

    const target = await service.getGroupAvatarUploadUrl(GROUP, { contentType: 'image/webp', sizeBytes: 10 });
    if (!target.ok) throw new Error('upload-url failed');
    expect(target.value.key.startsWith(`avatars/conversations/${GROUP}/`)).toBe(true);

    expect((await service.setGroupAvatar(GROUP, 'avatars/conversations/other/x.webp')).ok).toBe(false);
    expect((await service.setGroupAvatar(GROUP, target.value.key)).ok).toBe(true);
    const list = await service.listConversations();
    expect(list.ok && list.value.find((c) => c.id === GROUP)?.avatarUrl).toBeTruthy();
  });

  it('listConversationsInCommonWith returns only groups both are in now', async () => {
    const service = createMockChatService(ME);

    const withAlice = await service.listConversationsInCommonWith('seed-alice');
    expect(withAlice.ok && withAlice.value.map((c) => c.id)).toEqual([GROUP]);
    const withDung = await service.listConversationsInCommonWith('seed-dung');
    expect(withDung.ok && withDung.value).toEqual([]);
  });
});

describe('mock chat — release #11 browse paging (D-123)', () => {
  it('getMediaGallery pages newest first by seq, with a cursor only while more remain', async () => {
    const service = createMockChatService(ME);

    const first = await service.getMediaGallery(GROUP, 'image', null, 2);
    if (!first.ok) throw new Error('gallery failed');
    expect(first.value.items).toHaveLength(2);
    expect(first.value.items.every((m) => m.kind === 'image')).toBe(true);
    expect(first.value.items[0]!.seq).toBeGreaterThan(first.value.items[1]!.seq);
    expect(first.value.nextBeforeSeq).toBe(first.value.items[1]!.seq);

    const second = await service.getMediaGallery(GROUP, 'image', first.value.nextBeforeSeq, 2);
    if (!second.ok) throw new Error('gallery failed');
    expect(second.value.items).toHaveLength(1);
    expect(second.value.items[0]!.seq).toBeLessThan(first.value.nextBeforeSeq!);
    expect(second.value.nextBeforeSeq).toBeNull();
  });

  it('searchMessages is accent-insensitive and pages the same way', async () => {
    const service = createMockChatService(ME);
    await service.sendMessage(GROUP, { kind: 'text', body: 'Gặp ở thư viện nhé', clientMsgId: 'c1' });
    await service.sendMessage(GROUP, { kind: 'text', body: 'thu vien đóng cửa', clientMsgId: 'c2' });

    const first = await service.searchMessages(GROUP, 'THU VIEN', null, 1);
    if (!first.ok) throw new Error('search failed');
    expect(first.value.items.map((m) => m.body)).toEqual(['thu vien đóng cửa']);
    expect(first.value.nextBeforeSeq).not.toBeNull();

    const second = await service.searchMessages(GROUP, 'thư viện', first.value.nextBeforeSeq, 1);
    if (!second.ok) throw new Error('search failed');
    expect(second.value.items.map((m) => m.body)).toEqual(['Gặp ở thư viện nhé']);
    expect(second.value.nextBeforeSeq).toBeNull();
  });

  it('an empty query finds nothing rather than everything', async () => {
    const service = createMockChatService(ME);

    const result = await service.searchMessages(GROUP, '   ', null, 10);
    expect(result).toEqual({ ok: true, value: { items: [], nextBeforeSeq: null } });
  });
});
