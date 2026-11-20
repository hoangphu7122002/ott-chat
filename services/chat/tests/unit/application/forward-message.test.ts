import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, fixedClock, isErr, isOk, ok } from '@ott/kernel';
import { forwardMessage } from '@chat/application/forward-message.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  RecordingEventPublisher,
} from '@chat/tests/unit/fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const conversation = (id: string, overrides: Partial<Conversation> = {}): Conversation => ({
  id,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: id },
  avatarUrl: null,
  ownerId: 'owner',
  createdAt: NOW,
  deletedAt: null,
  ...overrides,
});

const member = (conversationId: string, userId: string, joinedAtSeq = 0): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const setup = async (
  options: { targetMember?: boolean; sourceJoinedAtSeq?: number; target?: Partial<Conversation> } = {},
) => {
  const conversations = new FakeConversationRepository([
    conversation('src'),
    conversation('dst', options.target),
  ]);
  const memberships = new FakeMembershipRepository([
    member('src', 'ann', options.sourceJoinedAtSeq ?? 0),
    ...(options.targetMember === false ? [] : [member('dst', 'ann')]),
  ]);
  const messages = new FakeMessageRepository();
  const events = new RecordingEventPublisher();
  const original = await messages.send('src', 'bob', { value: 'text' }, 'hello there', 'c-1', NOW);
  if (!original.ok) throw new Error('setup');
  const ports = { conversations, memberships, messages, events, clock: fixedClock(NOW) };
  return { ports, messages, events, original: original.value };
};

const input = (messageId: string) => ({
  callerId: 'ann',
  sourceConversationId: 'src',
  messageId,
  targetConversationId: 'dst',
  clientMsgId: 'fwd-1',
});

describe('forwardMessage', () => {
  it('copies the message into the target as the caller, marked with the original', async () => {
    const { ports, original, events } = await setup();
    const result = await forwardMessage(ports, input(original.id));

    expect(isOk(result)).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      conversationId: 'dst',
      senderId: 'ann',
      body: 'hello there',
      forwardedFromId: original.id,
    });
    expect(events.published).toHaveLength(1);
  });

  it('FR-5.12 — forwards the text as it stands now, as a fresh message: no edited mark, no mentions', async () => {
    const { ports, messages, original } = await setup();
    await messages.edit(original.id, 'hello there, corrected', [], NOW);

    const result = await forwardMessage(ports, input(original.id));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.body).toBe('hello there, corrected');
    expect(result.value.editedAt).toBeUndefined();
    expect(result.value.mentions).toBeUndefined();
  });

  it('FR-5.12 — a copy is a snapshot: editing the original afterwards leaves the copy as forwarded', async () => {
    const { ports, messages, original } = await setup();
    const copy = await forwardMessage(ports, input(original.id));
    if (!copy.ok) throw new Error('setup');

    await messages.edit(original.id, 'changed after forwarding', [], NOW);

    const stored = await messages.findById(copy.value.id);
    expect(stored.ok && stored.value.body).toBe('hello there');
  });

  it('carries an attachment over by reference, without asking storage', async () => {
    const { ports, messages } = await setup();
    const photo = await messages.send('src', 'bob', { value: 'image' }, '', 'c-2', NOW, {
      key: 'uploads/bob/p',
      contentType: 'image/png',
      sizeBytes: 10,
    });
    if (!photo.ok) throw new Error('setup');

    const result = await forwardMessage(ports, input(photo.value.id));
    expect(result.ok && result.value.attachment?.key).toBe('uploads/bob/p');
  });

  it('points at the first link when a forward is forwarded again', async () => {
    const { ports, original } = await setup();
    const first = await forwardMessage(ports, input(original.id));
    if (!first.ok) throw new Error('setup');

    // the copy now sits in `dst`; forward it back to `src` (Ann is in both)
    const again = await forwardMessage(
      {
        ...ports,
        memberships: new FakeMembershipRepository([member('src', 'ann'), member('dst', 'ann')]),
      },
      {
        callerId: 'ann',
        sourceConversationId: 'dst',
        messageId: first.value.id,
        targetConversationId: 'src',
        clientMsgId: 'fwd-2',
      },
    );
    expect(again.ok && again.value.forwardedFromId).toBe(original.id);
  });

  it('is idempotent on the new clientMsgId', async () => {
    const { ports, original, messages } = await setup();
    const a = await forwardMessage(ports, input(original.id));
    const b = await forwardMessage(ports, input(original.id));
    expect(a.ok && b.ok && a.value.id === b.value.id).toBe(true);
    expect(messages.all().filter((m) => m.conversationId === 'dst')).toHaveLength(1);
  });

  it('refuses a caller who is not in the target', async () => {
    const { ports, original } = await setup({ targetMember: false });
    expect(isErr(await forwardMessage(ports, input(original.id)))).toBe(true);
  });

  it('refuses a caller who is not in the source', async () => {
    const { ports, original } = await setup();
    const result = await forwardMessage(ports, { ...input(original.id), callerId: 'stranger' });
    expect(isErr(result)).toBe(true);
  });

  it('refuses a message from before the caller joined (FR-2.3)', async () => {
    const { ports, original } = await setup({ sourceJoinedAtSeq: 5 });
    const result = await forwardMessage(ports, input(original.id));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses a message that belongs to another conversation than the path says', async () => {
    const { ports, messages } = await setup();
    const elsewhere = await messages.send('dst', 'bob', { value: 'text' }, 'x', 'c-9', NOW);
    if (!elsewhere.ok) throw new Error('setup');
    const result = await forwardMessage(ports, input(elsewhere.value.id));
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses a retracted message', async () => {
    const { ports, original, messages } = await setup();
    await messages.retract(original.id, 'bob', null, NOW);
    const result = await forwardMessage(ports, input(original.id));
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('refuses a system message', async () => {
    const { ports, messages } = await setup();
    const line = await messages.appendSystem('src', { type: 'renamed', actorId: 'bob', name: 'n' }, NOW);
    if (!line.ok) throw new Error('setup');
    const result = await forwardMessage(ports, input(line.value.id));
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('refuses to forward into the same conversation', async () => {
    const { ports, original } = await setup();
    const result = await forwardMessage(ports, { ...input(original.id), targetConversationId: 'src' });
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('refuses a deleted target conversation', async () => {
    const { ports, original } = await setup({ target: { deletedAt: NOW } });
    const result = await forwardMessage(ports, input(original.id));
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses across a block in a direct target (D-120)', async () => {
    const { ports, original } = await setup({
      target: { kind: { value: 'direct' }, directKey: 'ann:zed', groupName: null },
    });
    const result = await forwardMessage(
      { ...ports, blocks: { blockedBetween: async () => ok(true) } },
      input(original.id),
    );
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('applies the banned-term policy to what it forwards (D-116)', async () => {
    const { ports, original } = await setup();
    const result = await forwardMessage({ ...ports, policy: { check: () => 'hello' } }, input(original.id));
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('applies the admin banned terms to what it forwards (D-187), and fails open when they cannot be read', async () => {
    const { ports, original } = await setup();
    const bannedTerms = {
      active: () => Promise.resolve(ok([{ term: 'hello', normalized: 'hello' }])),
    };
    const refused = await forwardMessage({ ...ports, bannedTerms }, input(original.id));
    expect(!refused.ok && refused.error.code).toBe('FORBIDDEN');

    const down = { active: () => Promise.resolve(err(appError(ErrorCode.Unavailable, 'down'))) };
    expect((await forwardMessage({ ...ports, bannedTerms: down }, input(original.id))).ok).toBe(true);
  });
});
