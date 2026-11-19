import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import { avatarColor, personAvatar } from '@web/shared/model/avatar';
import { avatarUrlByUserId, conversationAvatar } from './avatar';

const URL_A = 'https://cdn.example/avatars/users/a/1.webp';

describe('QA-1 — a person’s uploaded avatar reaches every place they are drawn', () => {
  const member = (userId: string, avatarUrl?: string | null): MemberDto => ({
    userId,
    role: 'member',
    joinedAtSeq: 0,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    displayName: userId,
    ...(avatarUrl !== undefined && { avatarUrl }),
  });

  it('a direct row and header draw the peer’s picture from peerAvatarUrl', () => {
    expect(conversationAvatar(conversation({ peerAvatarUrl: URL_A })).imageUrl).toBe(URL_A);
  });

  it('a direct conversation without a peer picture (or from an older server) draws initials', () => {
    expect(conversationAvatar(conversation({ peerAvatarUrl: null })).imageUrl).toBeNull();
    expect(conversationAvatar(conversation()).imageUrl).toBeNull();
  });

  it('a direct row never reads the group-only avatarUrl', () => {
    expect(conversationAvatar(conversation({ avatarUrl: URL_A })).imageUrl).toBeNull();
  });

  it('resolves run avatars over members and former members', () => {
    const lookup = avatarUrlByUserId(
      [member('a', URL_A), member('b', null)],
      [member('gone', 'https://x/g.webp')],
    );
    expect(lookup.get('a')).toBe(URL_A);
    expect(lookup.has('b')).toBe(false);
    expect(lookup.get('gone')).toBe('https://x/g.webp');
  });

  it('a current row wins over the stale former-member one, including a removed picture', () => {
    expect(avatarUrlByUserId([member('a', URL_A)], [member('a', 'https://x/old.webp')]).get('a')).toBe(URL_A);
    expect(avatarUrlByUserId([member('a', null)], [member('a', 'https://x/old.webp')]).has('a')).toBe(false);
  });

  it('a blank or absent avatarUrl is not a picture', () => {
    expect(avatarUrlByUserId([member('a', '  '), member('b')]).size).toBe(0);
  });
});

const PEER = '019d0000-0000-7000-8000-00000000000a';

const conversation = (over: Partial<ConversationDto> = {}): ConversationDto => ({
  id: '019d1111-1111-7111-8111-111111111111',
  kind: 'direct',
  name: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  lastMessageAt: null,
  lastMessagePreview: null,
  lastMessageSenderId: null,
  lastMessageSenderDisplayName: null,
  unreadCount: 0,
  peerUserId: PEER,
  peerDisplayName: 'Nguyễn Thị Hoàng Phương Thảo Linh',
  ...over,
});

describe('conversationAvatar', () => {
  it('draws a direct row as its peer — same colour and letters as that peer everywhere else', () => {
    const row = conversationAvatar(conversation());
    const peerHerself = personAvatar({
      userId: PEER,
      displayName: 'Nguyễn Thị Hoàng Phương Thảo Linh',
    });

    expect(row.color).toBe(peerHerself.color);
    expect(row.initials).toBe('NL');
    expect(row.shape).toBe('circle');
  });

  it('does not seed a direct row on the conversation — that was the defect', () => {
    const one = conversationAvatar(conversation({ id: 'conv-a' }));
    const two = conversationAvatar(conversation({ id: 'conv-b' }));
    expect(one.color).toBe(two.color);
  });

  it('is the same object for the list row and the thread header, so they cannot disagree', () => {
    const dto = conversation({ kind: 'group', name: 'Nhóm lớp', peerUserId: null, peerDisplayName: null });
    expect(conversationAvatar(dto)).toEqual(conversationAvatar(dto));
    expect(conversationAvatar(dto).shape).toBe('square');
  });

  it('falls back to the conversation id when a direct conversation has no peer yet', () => {
    const empty = conversation({ peerUserId: null, peerDisplayName: null, id: 'conv-lonely' });
    const avatar = conversationAvatar(empty);
    expect(avatar.color).toBe(avatarColor('conv-lonely'));
    expect(avatar.initials).toBeNull();
    expect(avatar.glyph).toBe('person');
  });
});
