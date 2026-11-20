import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { editMessage } from '@chat/application/edit-message.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  RecordingEventPublisher,
} from '@chat/tests/unit/fakes.js';

const SENT_AT = new Date('2026-11-18T10:00:00.000Z');
const minutesLater = (minutes: number): Date => new Date(SENT_AT.getTime() + minutes * 60_000);

const GROUP = 'group-1';
const DIRECT = 'direct-1';
const AN = 'user-an';
const BINH = 'user-binh';
const OUTSIDER = 'user-outsider';

const conversation = (id: string, kind: 'group' | 'direct'): Conversation => ({
  id,
  kind: { value: kind },
  directKey: kind === 'direct' ? `${AN}:${BINH}` : null,
  groupName: kind === 'group' ? { value: 'Book club' } : null,
  avatarUrl: null,
  ownerId: kind === 'group' ? AN : null,
  createdAt: SENT_AT,
  deletedAt: null,
});

const membership = (conversationId: string, userId: string, over: Partial<Membership> = {}): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
  ...over,
});

const message = (over: Partial<Message> = {}): Message => ({
  id: 'msg-1',
  conversationId: GROUP,
  senderId: AN,
  kind: { value: 'text' },
  body: 'meet at 7',
  clientMsgId: 'client-1',
  seq: 5,
  createdAt: SENT_AT,
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
  ...over,
});

const setup = (seed: Message[] = [message()], now: Date = minutesLater(1)) => {
  const events = new RecordingEventPublisher();
  const messages = new FakeMessageRepository(seed);
  return {
    events,
    messages,
    ports: {
      conversations: new FakeConversationRepository([
        conversation(GROUP, 'group'),
        conversation(DIRECT, 'direct'),
      ]),
      memberships: new FakeMembershipRepository([
        membership(GROUP, AN),
        membership(GROUP, BINH),
        membership(DIRECT, AN),
        membership(DIRECT, BINH),
      ]),
      messages,
      events,
      clock: fixedClock(now),
    },
  };
};

const input = (over: Partial<Parameters<typeof editMessage>[1]> = {}): Parameters<typeof editMessage>[1] => ({
  conversationId: GROUP,
  messageId: 'msg-1',
  editorId: AN,
  body: 'meet at 8',
  ...over,
});

describe('editMessage — the happy path (FR-5.12)', () => {
  it('replaces the body, stamps editedAt, and keeps id and seq', async () => {
    const { ports } = setup();
    const result = await editMessage(ports, input());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.body).toBe('meet at 8');
    expect(result.value.editedAt).toEqual(minutesLater(1));
    expect(result.value.id).toBe('msg-1');
    expect(result.value.seq).toBe(5);
  });

  it('publishes MessageEdited, never MessageSent — an edit is not a new message', async () => {
    const { ports, events } = setup();
    await editMessage(ports, input());

    expect(events.published).toHaveLength(1);
    expect(events.published[0]).toMatchObject({ type: 'MessageEdited', messageId: 'msg-1', senderId: AN });
    expect(events.published.some((event) => event.type === 'MessageSent')).toBe(false);
  });

  it('saving identical text is a no-op: no editedAt and no event', async () => {
    const { ports, events } = setup();
    const result = await editMessage(ports, input({ body: 'meet at 7' }));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.editedAt).toBeUndefined();
    expect(events.published).toHaveLength(0);
  });

  it('is allowed right up to the end of the window, measured from sending', async () => {
    const { ports } = setup([message()], minutesLater(15));
    expect((await editMessage(ports, input())).ok).toBe(true);
  });

  it('still works when no publisher is configured', async () => {
    const { ports } = setup();
    const result = await editMessage({ ...ports, events: undefined }, input());
    expect(result.ok).toBe(true);
  });
});

describe('editMessage — who and when', () => {
  it('refuses once the window has passed, with FORBIDDEN', async () => {
    const { ports, events } = setup([message()], minutesLater(15.01));
    const result = await editMessage(ports, input());

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Forbidden);
    expect(events.published).toHaveLength(0);
  });

  it('uses the configured window, not a hard-coded one', async () => {
    const { ports } = setup([message()], minutesLater(2));
    const result = await editMessage({ ...ports, editWindowMs: 60_000 }, input());
    expect(result.ok).toBe(false);
  });

  it('refuses anyone but the sender, even the group owner', async () => {
    const { ports } = setup([message({ senderId: BINH })]);
    const result = await editMessage(ports, input({ editorId: AN }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Forbidden);
  });

  it('refuses a sender who has since left the conversation', async () => {
    const { ports } = setup();
    const result = await editMessage(
      {
        ...ports,
        memberships: new FakeMembershipRepository([membership(GROUP, AN, { deletedAt: SENT_AT })]),
      },
      input(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Forbidden);
  });

  it('refuses a stranger to the conversation', async () => {
    const { ports } = setup();
    const result = await editMessage(ports, input({ editorId: OUTSIDER }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Forbidden);
  });

  it('answers NOT_FOUND for a message that belongs to another conversation', async () => {
    const { ports } = setup([message({ conversationId: DIRECT })]);
    const result = await editMessage(ports, input());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.NotFound);
  });

  it('answers NOT_FOUND for a soft-deleted message', async () => {
    const { ports } = setup([message({ deletedAt: SENT_AT })]);
    const result = await editMessage(ports, input());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.NotFound);
  });
});

describe('editMessage — what may be edited', () => {
  it('refuses a retracted message: a retraction wins', async () => {
    const { ports } = setup([message({ retractedAt: SENT_AT, retractedBy: AN })]);
    const result = await editMessage(ports, input());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a photo: only text can be edited', async () => {
    const { ports } = setup([message({ kind: { value: 'image' }, body: '' })]);
    const result = await editMessage(ports, input());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a system message', async () => {
    const { ports } = setup([message({ kind: { value: 'system' }, body: '' })]);
    const result = await editMessage(ports, input());
    expect(result.ok).toBe(false);
  });

  it('refuses editing to nothing: that is what retracting is for', async () => {
    const { ports } = setup();
    const result = await editMessage(ports, input({ body: '   ' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Invalid);
  });

  it('holds the new text to the banned-term policy, so an edit is not a way round it', async () => {
    const { ports, events } = setup();
    const result = await editMessage(
      { ...ports, policy: { check: (body: string) => (body.includes('spam') ? 'spam' : null) } },
      input({ body: 'buy spam now' }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Forbidden);
    expect(events.published).toHaveLength(0);
  });

  it('holds the new text to the admin banned terms too (D-187), and fails open when they cannot be read', async () => {
    const { ports } = setup();
    const bannedTerms = {
      active: () => Promise.resolve(ok([{ term: 'Spam', normalized: 'spam' }])),
    };
    const refused = await editMessage({ ...ports, bannedTerms }, input({ body: 'buy SPAM now' }));
    expect(!refused.ok && refused.error.code).toBe(ErrorCode.Forbidden);

    const down = { active: () => Promise.resolve(err(appError(ErrorCode.Unavailable, 'down'))) };
    const allowed = await editMessage({ ...ports, bannedTerms: down }, input({ body: 'buy spam now' }));
    expect(allowed.ok).toBe(true);
  });
});

describe('editMessage — mentions (FR-5.13)', () => {
  const edit = { body: 'meet at 8, @Bình', mentions: [{ userId: BINH, start: 11, length: 5 }] };

  it('stores the mentions an edit brings, in a group', async () => {
    const { ports } = setup();
    const result = await editMessage(ports, input(edit));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.mentions).toEqual(edit.mentions);
  });

  it('replaces the previous mentions whole: an edit that drops the @name drops the mention', async () => {
    const { ports } = setup([
      message({ body: 'hi @Bình', mentions: [{ userId: BINH, start: 3, length: 5 }] }),
    ]);
    const result = await editMessage(ports, input({ body: 'hi there' }));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.mentions).toBeUndefined();
  });

  it('refuses a mention of someone who is not a member of the group', async () => {
    const { ports } = setup();
    const result = await editMessage(
      ports,
      input({ body: 'hi @Zed', mentions: [{ userId: OUTSIDER, start: 3, length: 4 }] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a mention in a direct conversation', async () => {
    const { ports } = setup([message({ conversationId: DIRECT })]);
    const result = await editMessage(ports, input({ conversationId: DIRECT, ...edit }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a range the new body does not back', async () => {
    const { ports } = setup();
    const result = await editMessage(
      ports,
      input({ body: 'meet at 8', mentions: [{ userId: BINH, start: 0, length: 5 }] }),
    );
    expect(result.ok).toBe(false);
  });
});
