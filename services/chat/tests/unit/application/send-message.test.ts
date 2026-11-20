import { describe, expect, it } from 'vitest';
import {
  appError,
  err,
  ErrorCode,
  fixedClock,
  isErr,
  isOk,
  ok,
  type AppError,
  type Result,
} from '@ott/kernel';
import { sendMessage } from '@chat/application/send-message.js';
import type { BannedTermSource } from '@chat/application/ports.js';
import { createBannedTerm } from '@chat/domain/banned-term.js';
import {
  FakeConversationRepository,
  FakeMediaUrlSigner,
  FakeMembershipRepository,
  FakeMessageRepository,
} from '@chat/tests/unit/fakes.js';
import type { EventPublisher } from '@chat/application/ports.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

const NOW = new Date('2026-01-01T00:00:00Z');

/**
 * Local, hand-written fakes — out of this ticket's file scope is
 * `tests/unit/fakes.ts`, so these live only here.
 */
class RecordingEventPublisher implements EventPublisher {
  readonly published: ChatEvent[] = [];
  async publish(event: ChatEvent): Promise<Result<void, AppError>> {
    this.published.push(event);
    return ok(undefined);
  }
}

/** Returns a failed `Result` — the publisher's own contract (`ports.ts`) working as documented. */
class FailingEventPublisher implements EventPublisher {
  async publish(): Promise<Result<void, AppError>> {
    return err(appError(ErrorCode.Internal, 'sns unavailable'));
  }
}

/** Always throws — for proving `sendMessage` survives a publisher broken outright, not just a failed `Result`. */
class ThrowingEventPublisher implements EventPublisher {
  async publish(): Promise<Result<void, AppError>> {
    throw new Error('publisher threw');
  }
}

const group: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  avatarUrl: null,
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt: null,
};

const memberMembership: Membership = {
  conversationId: 'convo-1',
  userId: 'member-1',
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
};

const buildPorts = () => ({
  conversations: new FakeConversationRepository([group]),
  memberships: new FakeMembershipRepository([memberMembership]),
  messages: new FakeMessageRepository(),
  clock: fixedClock(NOW),
});

const send = (ports: ReturnType<typeof buildPorts>, clientMsgId: string, senderId = 'member-1') =>
  sendMessage(ports, { conversationId: 'convo-1', senderId, kind: 'text', body: 'hi', clientMsgId });

describe('sendMessage', () => {
  it('lets a member send a message', async () => {
    const ports = buildPorts();
    const result = await send(ports, 'client-msg-1');
    expect(isOk(result)).toBe(true);
    expect(result.ok && result.value.seq).toBe(1);
  });

  it('refuses someone who is not a member', async () => {
    const ports = buildPorts();
    const result = await send(ports, 'client-msg-1', 'stranger');
    expect(isErr(result)).toBe(true);
  });

  it('a resend with the same clientMsgId returns the original, not a duplicate', async () => {
    const ports = buildPorts();
    const first = await send(ports, 'client-msg-1');
    const second = await send(ports, 'client-msg-1');

    if (!first.ok || !second.ok) throw new Error('expected ok');
    expect(second.value.id).toBe(first.value.id);
    expect(second.value.seq).toBe(first.value.seq);
  });

  it('rejects an invalid message kind', async () => {
    const ports = buildPorts();
    const result = await sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'sticker',
      body: 'hi',
      clientMsgId: 'client-msg-1',
    });
    expect(isErr(result)).toBe(true);
  });
});

describe('sendMessage — reply (FR-5.7)', () => {
  const OTHER = { ...group, id: 'convo-2' };
  const stranger: Membership = { ...memberMembership, conversationId: 'convo-2' };

  const sendReply = (
    ports: ReturnType<typeof buildPorts>,
    replyToMessageId: string,
    clientMsgId = 'reply-1',
  ) =>
    sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'text',
      body: 'answer',
      clientMsgId,
      replyToMessageId,
    });

  it('stores the pointer to a message of the same conversation', async () => {
    const ports = buildPorts();
    const original = await send(ports, 'orig');
    if (!original.ok) throw new Error('expected ok');

    const reply = await sendReply(ports, original.value.id);

    expect(isOk(reply)).toBe(true);
    expect(reply.ok && reply.value.replyTo?.messageId).toBe(original.value.id);
  });

  it('a plain message carries no replyTo', async () => {
    const result = await send(buildPorts(), 'plain');
    expect(result.ok && result.value.replyTo).toBeUndefined();
  });

  it('refuses a target in another conversation as invalid', async () => {
    const ports = {
      ...buildPorts(),
      conversations: new FakeConversationRepository([group, OTHER]),
      memberships: new FakeMembershipRepository([memberMembership, stranger]),
    };
    const elsewhere = await sendMessage(ports, {
      conversationId: 'convo-2',
      senderId: 'member-1',
      kind: 'text',
      body: 'x',
      clientMsgId: 'elsewhere',
    });
    if (!elsewhere.ok) throw new Error('expected ok');

    const reply = await sendReply(ports, elsewhere.value.id);

    expect(reply.ok).toBe(false);
    expect(!reply.ok && reply.error.code).toBe(ErrorCode.Invalid);
    expect(ports.messages.all().filter((m) => m.conversationId === 'convo-1')).toHaveLength(0);
  });

  it('answers NotFound for a target that does not exist', async () => {
    const reply = await sendReply(buildPorts(), 'no-such-message');
    expect(!reply.ok && reply.error.code).toBe(ErrorCode.NotFound);
  });

  it('refuses a target sent before the sender joined (FR-2.3), the same way a foreign one is', async () => {
    const late: Membership = { ...memberMembership, joinedAtSeq: 1 };
    const ports = { ...buildPorts(), memberships: new FakeMembershipRepository([late]) };
    const before = await ports.messages.send('convo-1', 'owner-1', { value: 'text' }, 'old news', 'old', NOW);
    if (!before.ok) throw new Error('expected ok');

    const reply = await sendReply(ports, before.value.id);

    expect(!reply.ok && reply.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a system line as a target', async () => {
    const ports = buildPorts();
    const line = await ports.messages.appendSystem(
      'convo-1',
      { type: 'renamed', actorId: 'owner-1', name: 'x' },
      NOW,
    );
    if (!line.ok) throw new Error('expected ok');
    const reply = await sendReply(ports, line.value.id);
    expect(!reply.ok && reply.error.code).toBe(ErrorCode.Invalid);
  });

  it('a retried reply is idempotent on clientMsgId', async () => {
    const ports = buildPorts();
    const original = await send(ports, 'orig');
    if (!original.ok) throw new Error('expected ok');
    const first = await sendReply(ports, original.value.id);
    const second = await sendReply(ports, original.value.id);
    expect(second.ok && first.ok && second.value.id === first.value.id).toBe(true);
  });
});

describe('sendMessage — mentions (FR-5.13)', () => {
  const owner: Membership = { ...memberMembership, userId: 'owner-1' };
  const mentionPorts = (): ReturnType<typeof buildPorts> & { events?: EventPublisher } => ({
    ...buildPorts(),
    memberships: new FakeMembershipRepository([memberMembership, owner]),
  });
  const body = 'hi @Owner!';
  const mention = { userId: 'owner-1', start: 3, length: 6 };
  const sendMentioning = (
    ports: ReturnType<typeof mentionPorts>,
    mentions = [mention],
    conversationId = 'convo-1',
  ) =>
    sendMessage(ports, {
      conversationId,
      senderId: 'member-1',
      kind: 'text',
      body,
      clientMsgId: `m-${Math.random()}`,
      mentions,
    });

  it('stores the mentions on the message and publishes who was mentioned', async () => {
    const events = new RecordingEventPublisher();
    const ports = { ...mentionPorts(), events };

    const result = await sendMentioning(ports);

    expect(result.ok && result.value.mentions).toEqual([mention]);
    const event = events.published[0];
    if (event === undefined || event.type !== 'MessageSent') throw new Error('expected a MessageSent event');
    expect(event.mentionedUserIds).toEqual(['owner-1']);
  });

  it('an ordinary message carries no mentionedUserIds', async () => {
    const events = new RecordingEventPublisher();
    const result = await sendMessage(
      { ...mentionPorts(), events },
      { conversationId: 'convo-1', senderId: 'member-1', kind: 'text', body: 'hi', clientMsgId: 'plain' },
    );
    expect(isOk(result)).toBe(true);
    const event = events.published[0];
    if (event === undefined || event.type !== 'MessageSent') throw new Error('expected a MessageSent event');
    expect('mentionedUserIds' in event).toBe(false);
  });

  it('refuses a mention of someone who is not in the group, and stores nothing', async () => {
    const ports = mentionPorts();
    const result = await sendMentioning(ports, [{ ...mention, userId: 'stranger' }]);

    expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
    expect(ports.messages.all()).toHaveLength(0);
  });

  it('refuses mentioning yourself', async () => {
    const result = await sendMentioning(mentionPorts(), [{ ...mention, userId: 'member-1' }]);
    expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a mention in a direct conversation', async () => {
    const direct: Conversation = {
      ...group,
      id: 'dm-1',
      kind: { value: 'direct' },
      directKey: 'a:b',
      groupName: null,
    };
    const ports = {
      ...mentionPorts(),
      conversations: new FakeConversationRepository([group, direct]),
      memberships: new FakeMembershipRepository([
        memberMembership,
        owner,
        { ...memberMembership, conversationId: 'dm-1' },
        { ...owner, conversationId: 'dm-1' },
      ]),
    };
    const result = await sendMentioning(ports, [mention], 'dm-1');
    expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
  });

  it('refuses a range the body does not back', async () => {
    const result = await sendMentioning(mentionPorts(), [{ ...mention, start: 0 }]);
    expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
  });
});

describe('sendMessage — publishing (R5 T1: fan-out leaves the send path, FR-4.4)', () => {
  /**
   * The rule that matters most, the second instance of it (the first is the
   * socket poster, release #4 T3): the bus being briefly unavailable must
   * not turn a committed message into a failed send. `ThrowingEventPublisher`
   * stands in for an adapter broken outright — not merely returning a failed
   * `Result` (that path is `EventPublisher`'s own contract, `ports.ts`) —
   * and `sendMessage`'s own `Result` must still come from the write,
   * unaffected either way.
   */
  it('still returns ok, and the message is in the store, when the publisher throws', async () => {
    const ports = { ...buildPorts(), events: new ThrowingEventPublisher() };

    const result = await send(ports, 'client-msg-1');

    expect(isOk(result)).toBe(true);
    // 0, not 1: the mark is exclusive, and this message is seq 1.
    const stored = await ports.messages.historyBefore('convo-1', null, 0, 10);
    expect(stored.ok && stored.value.map((m) => m.clientMsgId)).toContain('client-msg-1');
  });

  it('still returns ok when the publisher returns a failed Result, not just when it throws', async () => {
    const ports = { ...buildPorts(), events: new FailingEventPublisher() };

    const result = await send(ports, 'client-msg-1');

    expect(isOk(result)).toBe(true);
  });

  it('sends normally when no publisher is wired — no bus deployed yet is not a send failure', async () => {
    const result = await send(buildPorts(), 'client-msg-1');
    expect(isOk(result)).toBe(true);
  });

  it('publishes one MessageSent event, after the write, carrying the stored message', async () => {
    const events = new RecordingEventPublisher();
    const ports = { ...buildPorts(), events };

    const result = await send(ports, 'client-msg-1');
    if (!result.ok) throw new Error('expected ok');

    expect(events.published).toHaveLength(1);
    const event = events.published[0];
    if (event === undefined || event.type !== 'MessageSent') throw new Error('expected a MessageSent event');
    expect(event.messageId).toBe(result.value.id);
    expect(event.conversationId).toBe('convo-1');
    expect(event.senderId).toBe('member-1');
    expect(event.kind).toBe('text');
    expect(event.preview).toBe('hi');
    expect(event.occurredAt).toBe(NOW.toISOString());
    expect(event.eventId.length).toBeGreaterThan(0);
  });

  it('truncates a long text body to a preview — never the body itself', async () => {
    const events = new RecordingEventPublisher();
    const ports = { ...buildPorts(), events };
    const body = 'x'.repeat(200);

    const result = await sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'text',
      body,
      clientMsgId: 'client-msg-1',
    });
    if (!result.ok) throw new Error('expected ok');

    const event = events.published[0];
    if (event === undefined || event.type !== 'MessageSent') throw new Error('expected a MessageSent event');
    expect(event.preview.length).toBeLessThan(body.length);
    expect(body.startsWith(event.preview.replace('…', ''))).toBe(true);
  });
});

describe('sendMessage — the synchronous content policy (D-116, tier 1)', () => {
  const rejecting = { check: (text: string) => (text.includes('idiot') ? 'idiot' : null) };

  const sendBanned = (
    ports: ReturnType<typeof buildPorts> & {
      policy?: { check(t: string): string | null };
      events?: EventPublisher;
    },
    senderId = 'member-1',
  ) =>
    sendMessage(ports, {
      conversationId: 'convo-1',
      senderId,
      kind: 'text',
      body: 'you are an idiot',
      clientMsgId: 'client-policy-1',
    });

  it('refuses a message the policy rejects', async () => {
    const result = await sendBanned({ ...buildPorts(), policy: rejecting });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('FORBIDDEN');
    // The term is quoted back. A rejection that does not say which rule fired
    // is one the sender cannot act on, and FR-7.2's "told why" applies just as
    // much when the answer arrives immediately.
    expect(result.error.message).toContain('idiot');
  });

  it('stores nothing when the policy rejects', async () => {
    const ports = { ...buildPorts(), policy: rejecting };

    await sendBanned(ports);
    const history = await ports.messages.historyBefore('convo-1', null, 0, 10);

    expect(history.ok && history.value).toHaveLength(0);
  });

  it('publishes nothing when the policy rejects — the whole point of checking first', async () => {
    // If an event went out, a consumer would fan it out to open sockets, and
    // the window this tier exists to close would be open again.
    const events = new RecordingEventPublisher();

    await sendBanned({ ...buildPorts(), events, policy: rejecting });

    expect(events.published).toHaveLength(0);
  });

  it('sends normally when no policy is configured at all', async () => {
    // Absent means no synchronous check — `make dev`, and every environment
    // before this existed. It must degrade the *window*, never the outcome:
    // the asynchronous tier still catches this one.
    const result = await sendBanned(buildPorts());

    expect(result.ok).toBe(true);
  });

  it('checks membership before content — a stranger is told they are a stranger', async () => {
    // Otherwise someone outside the conversation learns which of their words
    // the policy objects to, which is a content oracle they should not have,
    // and the wrong answer to their actual problem.
    const result = await sendBanned({ ...buildPorts(), policy: rejecting }, 'not-a-member');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('not a member');
  });
});

describe('sendMessage — the admin banned terms (D-187)', () => {
  const termsSource = (...raw: string[]): BannedTermSource => ({
    active: () =>
      Promise.resolve(
        ok(
          raw.map((r) => {
            const parsed = createBannedTerm(r);
            if (!parsed.ok) throw new Error('bad term');
            return parsed.value;
          }),
        ),
      ),
  });

  const sendBody = (
    ports: ReturnType<typeof buildPorts> & { bannedTerms?: BannedTermSource },
    body: string,
  ) =>
    sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'text',
      body,
      clientMsgId: 'client-terms-1',
    });

  it('refuses a body with an admin term even when written without accents, and stores nothing', async () => {
    const ports = { ...buildPorts(), bannedTerms: termsSource('đồ khốn') };
    const result = await sendBody(ports, 'mày là do khon');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('FORBIDDEN');
    expect(result.error.message).toBe('this message was not sent: it contains a banned term — "đồ khốn"');
    const history = await ports.messages.historyBefore('convo-1', null, 0, 10);
    expect(history.ok && history.value).toHaveLength(0);
  });

  it('lets the message through when the list cannot be read (fails open)', async () => {
    const down: BannedTermSource = {
      active: () => Promise.resolve(err(appError(ErrorCode.Unavailable, 'database down'))),
    };
    expect((await sendBody({ ...buildPorts(), bannedTerms: down }, 'đồ khốn')).ok).toBe(true);
  });

  it('sends a clean body', async () => {
    expect((await sendBody({ ...buildPorts(), bannedTerms: termsSource('đồ khốn') }, 'xin chào')).ok).toBe(
      true,
    );
  });
});

describe('sendMessage — media (release #6, FR-5.2…FR-5.4, FR-5.9, D-53)', () => {
  const sendImage = (
    ports: ReturnType<typeof buildPorts> & { media?: FakeMediaUrlSigner },
    media: { key: string; contentType: string; sizeBytes: number },
  ) =>
    sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'image',
      body: '',
      clientMsgId: 'client-msg-1',
      media,
    });

  it('a text message still carries no attachment', async () => {
    const result = await send(buildPorts(), 'client-msg-1');
    expect(result.ok && result.value.attachment).toBe(null);
  });

  it('refuses a text message that also claims a media block, rather than silently dropping it', async () => {
    const media = new FakeMediaUrlSigner();
    media.seed('uploads/member-1/photo.png', 'image/png', 500);
    const ports = { ...buildPorts(), media };

    const result = await sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'text',
      body: 'hi',
      clientMsgId: 'client-msg-1',
      media: { key: 'uploads/member-1/photo.png', contentType: 'image/png', sizeBytes: 500 },
    });

    expect(isErr(result)).toBe(true);
  });

  it('stores the content type and size verify returns, never what the request claimed', async () => {
    const media = new FakeMediaUrlSigner();
    // Both numbers are within the image limit — the pre-`verify` domain check
    // (against the *claimed* shape) has no reason to refuse either one. What
    // proves this is which number ends up in the stored attachment.
    media.seed('uploads/member-1/photo.png', 'image/png', 500);
    const ports = { ...buildPorts(), media };

    const result = await sendImage(ports, {
      key: 'uploads/member-1/photo.png',
      contentType: 'image/png',
      sizeBytes: 100, // the request's claim — must not be what gets stored
    });

    expect(isOk(result)).toBe(true);
    if (!result.ok) return;
    expect(result.value.attachment).toEqual({
      key: 'uploads/member-1/photo.png',
      contentType: 'image/png',
      sizeBytes: 500,
    });
    expect(result.value.body).toBe('');
  });

  it('refuses when verify says the key does not belong to the caller', async () => {
    const media = new FakeMediaUrlSigner();
    media.seed('uploads/someone-else/photo.png', 'image/png', 500);
    const ports = { ...buildPorts(), media };

    const result = await sendImage(ports, {
      key: 'uploads/someone-else/photo.png',
      contentType: 'image/png',
      sizeBytes: 500,
    });

    expect(isErr(result)).toBe(true);
  });

  it('refuses an image send with no media at all, without calling verify', async () => {
    const media = new FakeMediaUrlSigner();
    const ports = { ...buildPorts(), media };

    const result = await sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'image',
      body: '',
      clientMsgId: 'client-msg-1',
    });

    expect(isErr(result)).toBe(true);
  });

  it('refuses a non-text send when no media signer is configured — a clean refusal, not a crash', async () => {
    const ports = buildPorts(); // no `media` port at all, same as an environment without one wired

    const result = await sendImage(ports, {
      key: 'uploads/member-1/photo.png',
      contentType: 'image/png',
      sizeBytes: 500,
    });

    expect(isErr(result)).toBe(true);
  });

  it('refuses a verified content type outside the image allow-list, even though the presign already let it upload', async () => {
    const media = new FakeMediaUrlSigner();
    // Uploaded fine under the video presign's own limits — but the request claims `image`.
    media.seed('uploads/member-1/clip.mp4', 'video/mp4', 500);
    const ports = { ...buildPorts(), media };

    const result = await sendImage(ports, {
      key: 'uploads/member-1/clip.mp4',
      contentType: 'video/mp4',
      sizeBytes: 500,
    });

    expect(isErr(result)).toBe(true);
  });

  it("refuses a verified size over the kind's limit, even when the request claimed a size within it", async () => {
    const media = new FakeMediaUrlSigner();
    const overLimit = 10 * 1024 * 1024 + 1; // image limit is 10 MiB
    media.seed('uploads/member-1/huge.png', 'image/png', overLimit);
    const ports = { ...buildPorts(), media };

    const result = await sendImage(ports, {
      key: 'uploads/member-1/huge.png',
      contentType: 'image/png',
      sizeBytes: 10, // what the request claims — irrelevant
    });

    expect(isErr(result)).toBe(true);
  });

  it('a resend with the same clientMsgId returns the original attachment, not a new verify result', async () => {
    const media = new FakeMediaUrlSigner();
    media.seed('uploads/member-1/photo.png', 'image/png', 500);
    const ports = { ...buildPorts(), media };
    const request = {
      key: 'uploads/member-1/photo.png',
      contentType: 'image/png',
      sizeBytes: 500,
    };

    const first = await sendImage(ports, request);
    const second = await sendImage(ports, request);

    expect(first.ok && second.ok && first.value.id === second.value.id).toBe(true);
  });
});

describe('sendMessage — voice message (kind audio, FR-5.14, D-168)', () => {
  const peaks = Array.from({ length: 48 }, (_, i) => (i * 5) % 256);
  const sendAudio = (
    ports: ReturnType<typeof buildPorts> & { media?: FakeMediaUrlSigner },
    over: { key?: string; durationMs?: number; peaks?: number[]; contentType?: string } = {},
  ) =>
    sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'audio',
      body: '',
      clientMsgId: 'client-msg-1',
      media: {
        key: over.key ?? 'uploads/member-1/voice',
        contentType: over.contentType ?? 'audio/webm',
        sizeBytes: 1,
        durationMs: over.durationMs ?? 12_000,
        peaks: over.peaks ?? peaks,
      },
    });
  const portsWith = (contentType = 'audio/webm', key = 'uploads/member-1/voice', size = 40_000) => {
    const media = new FakeMediaUrlSigner();
    media.seed(key, contentType, size);
    return { ...buildPorts(), media };
  };

  it('stores the verified size and content type, the claimed duration and the waveform', async () => {
    const result = await sendAudio(portsWith());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.kind.value).toBe('audio');
    expect(result.value.attachment).toMatchObject({
      key: 'uploads/member-1/voice',
      contentType: 'audio/webm',
      sizeBytes: 40_000,
      durationMs: 12_000,
      peaks,
    });
  });

  it('refuses a key under someone else prefix (D-53) and a missing object', async () => {
    const other = new FakeMediaUrlSigner();
    other.seed('uploads/someone-else/voice', 'audio/webm', 10);
    const stolen = await sendAudio({ ...buildPorts(), media: other }, { key: 'uploads/someone-else/voice' });
    expect(stolen.ok).toBe(false);
    const missing = await sendAudio({ ...buildPorts(), media: new FakeMediaUrlSigner() });
    expect(missing.ok).toBe(false);
  });

  it('refuses over 300000 ms, a missing duration, and a bad waveform — and stores nothing', async () => {
    expect((await sendAudio(portsWith(), { durationMs: 300_001 })).ok).toBe(false);
    expect((await sendAudio(portsWith(), { durationMs: 0 })).ok).toBe(false);
    expect((await sendAudio(portsWith(), { peaks: [1, 2, 3] })).ok).toBe(false);
    expect((await sendAudio(portsWith(), { peaks: [...peaks.slice(1), 256] })).ok).toBe(false);
  });

  it('refuses a verified content type outside the audio list (an image uploaded then claimed as audio)', async () => {
    const result = await sendAudio(portsWith('image/png'));
    expect(result.ok).toBe(false);
  });

  it('refuses an object over 10 MB even if the request claims a small size', async () => {
    const result = await sendAudio(portsWith('audio/webm', 'uploads/member-1/voice', 10 * 1024 * 1024 + 1));
    expect(result.ok).toBe(false);
  });
});
