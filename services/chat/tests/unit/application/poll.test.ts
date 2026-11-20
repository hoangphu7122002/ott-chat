import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, ok, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import { closePoll } from '@chat/application/close-poll.js';
import { loadPollViews } from '@chat/application/poll-view.js';
import { sendMessage } from '@chat/application/send-message.js';
import { votePoll } from '@chat/application/vote-poll.js';
import type { EventPublisher } from '@chat/application/ports.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakePollRepository,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';

const NOW = new Date('2026-06-01T10:00:00Z');

class Recorder implements EventPublisher {
  readonly events: ChatEvent[] = [];
  async publish(event: ChatEvent): Promise<Result<void, AppError>> {
    this.events.push(event);
    return ok(undefined);
  }
}

const group: Conversation = {
  id: 'g1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Lop' },
  avatarUrl: null,
  ownerId: 'an',
  createdAt: NOW,
  deletedAt: null,
};
const direct: Conversation = {
  id: 'd1',
  kind: { value: 'direct' },
  directKey: directKeyFor('an', 'binh'),
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: NOW,
  deletedAt: null,
};

const member = (conversationId: string, userId: string, over: Partial<Membership> = {}): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
  ...over,
});

const setup = (
  over: { memberships?: Membership[]; blocks?: FakeBlockChecker; limiter?: RateLimiter } = {},
) => {
  const messages = new FakeMessageRepository();
  const polls = new FakePollRepository(messages);
  const events = new Recorder();
  const clockRef = { now: NOW };
  const ports = {
    conversations: new FakeConversationRepository([group, direct]),
    memberships: new FakeMembershipRepository(
      over.memberships ?? [
        member('g1', 'an'),
        member('g1', 'binh'),
        member('g1', 'chi'),
        member('d1', 'an'),
        member('d1', 'binh'),
      ],
    ),
    messages,
    polls,
    events,
    blocks: over.blocks ?? new FakeBlockChecker(),
    friends: new FakeFriendshipChecker().befriend('an', 'binh'),
    limiter: over.limiter,
    clock: { now: () => clockRef.now },
  };
  return { ports, messages, polls, events, clockRef };
};

type Setup = ReturnType<typeof setup>;

/** An `an`-created poll in the group, through the real `sendMessage`. */
const createPoll = async (
  s: Setup,
  over: {
    multiple?: boolean;
    anonymous?: boolean;
    closesAt?: string;
    conversationId?: string;
    senderId?: string;
  } = {},
) => {
  const result = await sendMessage(s.ports, {
    conversationId: over.conversationId ?? 'g1',
    senderId: over.senderId ?? 'an',
    kind: 'poll',
    body: ' Lunch? ',
    clientMsgId: `poll-${Math.random()}`,
    poll: {
      options: ['Pho', 'Bun cha', 'Com tam'],
      ...(over.multiple === undefined ? {} : { multiple: over.multiple }),
      ...(over.anonymous === undefined ? {} : { anonymous: over.anonymous }),
      ...(over.closesAt === undefined ? {} : { closesAt: over.closesAt }),
    },
  });
  if (!result.ok) throw new Error(`could not create the poll: ${result.error.message}`);
  return result.value;
};

const vote = (s: Setup, messageId: string, callerId: string, optionIds: string[], conversationId = 'g1') =>
  votePoll(s.ports, { conversationId, messageId, callerId, optionIds });

const code = (result: Result<unknown, AppError>) => (result.ok ? 'OK' : result.error.code);

describe('sendMessage — a poll (FR-5.17)', () => {
  it('stores the trimmed question as the body and the validated definition', async () => {
    const s = setup();
    const message = await createPoll(s, { multiple: true, anonymous: true });
    expect(message.kind.value).toBe('poll');
    expect(message.body).toBe('Lunch?');
    expect(message.poll).toMatchObject({
      multiple: true,
      anonymous: true,
      closesAt: null,
      closedAt: null,
      options: [
        { id: 'o1', text: 'Pho' },
        { id: 'o2', text: 'Bun cha' },
        { id: 'o3', text: 'Com tam' },
      ],
    });
  });

  it('works in a direct conversation too', async () => {
    const s = setup();
    const message = await createPoll(s, { conversationId: 'd1' });
    expect(message.conversationId).toBe('d1');
  });

  it('publishes MessageSent with kind poll and a "Poll: question" preview', async () => {
    const s = setup();
    await createPoll(s);
    expect(s.events.events[0]).toMatchObject({ type: 'MessageSent', kind: 'poll', preview: 'Poll: Lunch?' });
  });

  const send = (s: Setup, input: Partial<Parameters<typeof sendMessage>[1]>) =>
    sendMessage(s.ports, {
      conversationId: 'g1',
      senderId: 'an',
      kind: 'poll',
      body: 'Q?',
      clientMsgId: 'c1',
      poll: { options: ['A', 'B'] },
      ...input,
    });

  it('refuses a poll without a definition, and a definition on any other kind', async () => {
    const s = setup();
    expect(
      code(
        await sendMessage(s.ports, {
          conversationId: 'g1',
          senderId: 'an',
          kind: 'poll',
          body: 'Q?',
          clientMsgId: 'no-def',
        }),
      ),
    ).toBe(ErrorCode.Invalid);
    expect(code(await send(s, { kind: 'text', body: 'hi' }))).toBe(ErrorCode.Invalid);
  });

  it('refuses an empty question, one option, duplicate options, a past or far close time', async () => {
    const s = setup();
    expect(code(await send(s, { body: '  ' }))).toBe(ErrorCode.Invalid);
    expect(code(await send(s, { poll: { options: ['A'] } }))).toBe(ErrorCode.Invalid);
    expect(code(await send(s, { poll: { options: ['A', 'a'] } }))).toBe(ErrorCode.Invalid);
    expect(code(await send(s, { poll: { options: ['A', 'B'], closesAt: '2026-05-01T00:00:00Z' } }))).toBe(
      ErrorCode.Invalid,
    );
    expect(code(await send(s, { poll: { options: ['A', 'B'], closesAt: '2027-06-01T00:00:00Z' } }))).toBe(
      ErrorCode.Invalid,
    );
    expect(code(await send(s, { poll: { options: ['A', 'B'], closesAt: 'tomorrow' } }))).toBe(
      ErrorCode.Invalid,
    );
    expect(s.messages.all()).toHaveLength(0);
  });

  it('applies the content policy to the options as well as the question', async () => {
    const s = setup();
    const policy = { check: (text: string) => (text.includes('banned') ? 'banned' : null) };
    const result = await sendMessage(
      { ...s.ports, policy },
      {
        conversationId: 'g1',
        senderId: 'an',
        kind: 'poll',
        body: 'fine question',
        clientMsgId: 'c1',
        poll: { options: ['ok', 'a banned option'] },
      },
    );
    expect(code(result)).toBe(ErrorCode.Forbidden);
    expect(s.messages.all()).toHaveLength(0);
  });

  it('refuses a non-member, and a poll across a block in a direct conversation', async () => {
    const s = setup({ blocks: new FakeBlockChecker().block('binh', 'an') });
    expect(code(await send(s, { senderId: 'stranger' }))).toBe(ErrorCode.Forbidden);
    expect(code(await send(s, { conversationId: 'd1' }))).toBe(ErrorCode.Forbidden);
  });
});

describe('votePoll (FR-5.17)', () => {
  it('records a vote and answers the poll as the voter sees it', async () => {
    const s = setup();
    const poll = await createPoll(s);
    const result = await vote(s, poll.id, 'binh', ['o2']);
    expect(result.ok && result.value.options.map((o) => [o.id, o.count, o.mine])).toEqual([
      ['o1', 0, false],
      ['o2', 1, true],
      ['o3', 0, false],
    ]);
    expect(result.ok && result.value.voterCount).toBe(1);
  });

  it('changing a vote on a single-choice poll REPLACES it: still one vote, on the new option', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await vote(s, poll.id, 'binh', ['o1']);
    const changed = await vote(s, poll.id, 'binh', ['o3']);
    expect(s.polls.votesOf(poll.id, 'binh')).toEqual(['o3']);
    expect(changed.ok && changed.value.options.map((o) => o.count)).toEqual([0, 0, 1]);
    expect(changed.ok && changed.value.voterCount).toBe(1);
  });

  it('refuses two options on a single-choice poll and stores nothing of that request', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await vote(s, poll.id, 'binh', ['o1']);
    expect(code(await vote(s, poll.id, 'binh', ['o2', 'o3']))).toBe(ErrorCode.Invalid);
    expect(s.polls.votesOf(poll.id, 'binh')).toEqual(['o1']);
  });

  it('a multiple-choice poll takes several options, and a change replaces the whole set', async () => {
    const s = setup();
    const poll = await createPoll(s, { multiple: true });
    await vote(s, poll.id, 'binh', ['o1', 'o3']);
    expect(s.polls.votesOf(poll.id, 'binh')).toEqual(['o1', 'o3']);
    const result = await vote(s, poll.id, 'binh', ['o2', 'o3']);
    expect(s.polls.votesOf(poll.id, 'binh')).toEqual(['o2', 'o3']);
    expect(result.ok && result.value.voterCount).toBe(1);
  });

  it('is idempotent: the same vote twice is the same state', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await vote(s, poll.id, 'binh', ['o2']);
    const again = await vote(s, poll.id, 'binh', ['o2']);
    expect(again.ok && again.value.options.map((o) => o.count)).toEqual([0, 1, 0]);
  });

  it('an empty list withdraws the vote', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await vote(s, poll.id, 'binh', ['o2']);
    const result = await vote(s, poll.id, 'binh', []);
    expect(result.ok && result.value.voterCount).toBe(0);
    expect(s.polls.votesOf(poll.id, 'binh')).toEqual([]);
  });

  it('refuses an option the poll does not have', async () => {
    const s = setup();
    const poll = await createPoll(s);
    expect(code(await vote(s, poll.id, 'binh', ['o9']))).toBe(ErrorCode.Invalid);
  });

  it('shows each voter only their own `mine`, and lists voters on an open poll', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await vote(s, poll.id, 'binh', ['o1']);
    const result = await vote(s, poll.id, 'chi', ['o1']);
    expect(result.ok && result.value.options[0]).toMatchObject({
      count: 2,
      mine: true,
      voterIds: ['binh', 'chi'],
    });
  });

  it('on an anonymous poll never reveals who voted', async () => {
    const s = setup();
    const poll = await createPoll(s, { anonymous: true });
    await vote(s, poll.id, 'binh', ['o1']);
    const result = await vote(s, poll.id, 'chi', ['o2']);
    expect(result.ok && result.value.options.map((o) => o.count)).toEqual([1, 1, 0]);
    expect(JSON.stringify(result.ok && result.value)).not.toContain('binh');
    for (const option of (result.ok && result.value.options) || [])
      expect(option).not.toHaveProperty('voterIds');
  });

  it('publishes PollChanged (voted) so realtime updates every screen', async () => {
    const s = setup();
    const poll = await createPoll(s);
    s.events.events.length = 0;
    await vote(s, poll.id, 'binh', ['o1']);
    expect(s.events.events).toHaveLength(1);
    expect(s.events.events[0]).toMatchObject({
      type: 'PollChanged',
      messageId: poll.id,
      conversationId: 'g1',
      actorId: 'binh',
      change: 'voted',
    });
  });

  it('a failed publish never fails the vote', async () => {
    const s = setup();
    const poll = await createPoll(s);
    const throwing: EventPublisher = {
      async publish() {
        throw new Error('sns down');
      },
    };
    const result = await votePoll(
      { ...s.ports, events: throwing },
      {
        conversationId: 'g1',
        messageId: poll.id,
        callerId: 'binh',
        optionIds: ['o1'],
      },
    );
    expect(result.ok).toBe(true);
    const failing: EventPublisher = { publish: async () => err(appError(ErrorCode.Internal, 'x')) };
    expect(
      (
        await votePoll(
          { ...s.ports, events: failing },
          { conversationId: 'g1', messageId: poll.id, callerId: 'binh', optionIds: [] },
        )
      ).ok,
    ).toBe(true);
  });

  describe('who may vote', () => {
    it('refuses a non-member and a removed member', async () => {
      const s = setup({
        memberships: [member('g1', 'an'), member('g1', 'gone', { deletedAt: NOW, leftAtSeq: 9 })],
      });
      const poll = await createPoll(s);
      expect(code(await vote(s, poll.id, 'stranger', ['o1']))).toBe(ErrorCode.Forbidden);
      expect(code(await vote(s, poll.id, 'gone', ['o1']))).toBe(ErrorCode.Forbidden);
    });

    it('respects the membership floor: a poll sent before the member joined is not theirs to vote on', async () => {
      const s = setup({ memberships: [member('g1', 'an'), member('g1', 'late', { joinedAtSeq: 1 })] });
      const poll = await createPoll(s); // seq 1
      expect(poll.seq).toBe(1);
      expect(code(await vote(s, poll.id, 'late', ['o1']))).toBe(ErrorCode.NotFound);
      const after = await createPoll(s); // seq 2
      expect((await vote(s, after.id, 'late', ['o1'])).ok).toBe(true);
    });

    it('refuses a vote across a block in a direct conversation, and fails closed when blocks are unknown', async () => {
      const base = setup({ blocks: new FakeBlockChecker() });
      const sent = await createPoll(base, { conversationId: 'd1' });
      const input = { conversationId: 'd1', messageId: sent.id, callerId: 'binh', optionIds: ['o1'] };
      // The block appears after the poll was sent.
      const blocked = await votePoll(
        { ...base.ports, blocks: new FakeBlockChecker().block('an', 'binh') },
        input,
      );
      expect(code(blocked)).toBe(ErrorCode.Forbidden);
      expect((await votePoll({ ...base.ports, blocks: undefined }, input)).ok).toBe(false);
      expect((await votePoll(base.ports, input)).ok).toBe(true);
    });

    it('refuses a mismatched conversation id, a missing message and a message that is not a poll', async () => {
      const s = setup();
      const poll = await createPoll(s);
      expect(code(await vote(s, poll.id, 'binh', ['o1'], 'd1'))).toBe(ErrorCode.NotFound);
      expect(code(await vote(s, 'missing', 'binh', ['o1']))).toBe(ErrorCode.NotFound);
      const text = await sendMessage(s.ports, {
        conversationId: 'g1',
        senderId: 'an',
        kind: 'text',
        body: 'hi',
        clientMsgId: 'plain',
      });
      if (!text.ok) throw new Error('send');
      expect(code(await vote(s, text.value.id, 'binh', ['o1']))).toBe(ErrorCode.Invalid);
    });

    it('refuses a vote on a retracted poll', async () => {
      const s = setup();
      const poll = await createPoll(s);
      await s.messages.retract(poll.id, 'an', null, NOW);
      expect(code(await vote(s, poll.id, 'binh', ['o1']))).toBe(ErrorCode.Invalid);
    });
  });

  describe('closing', () => {
    it('refuses a vote at or after the scheduled close time (CONFLICT), and accepts one just before', async () => {
      const s = setup();
      const poll = await createPoll(s, { closesAt: '2026-06-01T11:00:00Z' });
      s.clockRef.now = new Date('2026-06-01T10:59:59Z');
      expect((await vote(s, poll.id, 'binh', ['o1'])).ok).toBe(true);
      s.clockRef.now = new Date('2026-06-01T11:00:00Z');
      const late = await vote(s, poll.id, 'binh', ['o2']);
      expect(code(late)).toBe(ErrorCode.Conflict);
      expect(s.polls.votesOf(poll.id, 'binh')).toEqual(['o1']);
    });

    it('refuses a vote once the creator has closed it', async () => {
      const s = setup();
      const poll = await createPoll(s);
      await vote(s, poll.id, 'binh', ['o1']);
      expect(
        (await closePoll(s.ports, { conversationId: 'g1', messageId: poll.id, callerId: 'an' })).ok,
      ).toBe(true);
      expect(code(await vote(s, poll.id, 'binh', ['o2']))).toBe(ErrorCode.Conflict);
      expect(code(await vote(s, poll.id, 'chi', ['o2']))).toBe(ErrorCode.Conflict);
      expect(s.polls.votesOf(poll.id, 'binh')).toEqual(['o1']);
    });
  });

  it('is rate limited per voter', async () => {
    const limiter: RateLimiter = {
      take: async (rule) =>
        rule === 'chat.vote'
          ? err(appError(ErrorCode.RateLimited, 'slow down', { retryAfterSec: 5 }))
          : ok(undefined),
    };
    const s = setup({ limiter });
    const poll = await createPoll(s);
    const result = await vote(s, poll.id, 'binh', ['o1']);
    expect(code(result)).toBe(ErrorCode.RateLimited);
    expect(s.polls.votesOf(poll.id, 'binh')).toEqual([]);
  });
});

describe('closePoll (FR-5.17)', () => {
  const close = (s: Setup, messageId: string, callerId: string) =>
    closePoll(s.ports, { conversationId: 'g1', messageId, callerId });

  it('lets the creator close it, keeps the votes, and publishes PollChanged (closed)', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await vote(s, poll.id, 'binh', ['o1']);
    s.events.events.length = 0;
    const result = await close(s, poll.id, 'an');
    expect(result.ok && result.value.closedAt).toBe(NOW.toISOString());
    expect(result.ok && result.value.options[0]?.count).toBe(1);
    expect(s.events.events).toEqual([
      expect.objectContaining({ type: 'PollChanged', change: 'closed', actorId: 'an' }),
    ]);
  });

  it('refuses everyone but the creator — a group owner included', async () => {
    const s = setup();
    const poll = await createPoll(s, { senderId: 'binh' });
    expect(code(await close(s, poll.id, 'an'))).toBe(ErrorCode.Forbidden); // `an` owns the group
    expect(code(await close(s, poll.id, 'chi'))).toBe(ErrorCode.Forbidden);
    expect(code(await close(s, poll.id, 'stranger'))).toBe(ErrorCode.Forbidden);
  });

  it('is idempotent: closing again keeps the first close time and publishes nothing more', async () => {
    const s = setup();
    const poll = await createPoll(s);
    await close(s, poll.id, 'an');
    s.clockRef.now = new Date('2026-06-01T12:00:00Z');
    s.events.events.length = 0;
    const again = await close(s, poll.id, 'an');
    expect(again.ok && again.value.closedAt).toBe(NOW.toISOString());
    expect(s.events.events).toHaveLength(0);
  });

  it('refuses a message that is not a poll and a retracted poll', async () => {
    const s = setup();
    const text = await sendMessage(s.ports, {
      conversationId: 'g1',
      senderId: 'an',
      kind: 'text',
      body: 'hi',
      clientMsgId: 'plain',
    });
    if (!text.ok) throw new Error('send');
    expect(code(await close(s, text.value.id, 'an'))).toBe(ErrorCode.Invalid);
    const poll = await createPoll(s);
    await s.messages.retract(poll.id, 'an', null, NOW);
    expect(code(await close(s, poll.id, 'an'))).toBe(ErrorCode.Invalid);
  });
});

describe('loadPollViews (history and sync)', () => {
  it('tallies only the live polls, in one read, per viewer', async () => {
    const s = setup();
    const live = await createPoll(s);
    const retracted = await createPoll(s);
    const text = await sendMessage(s.ports, {
      conversationId: 'g1',
      senderId: 'an',
      kind: 'text',
      body: 'hi',
      clientMsgId: 'plain',
    });
    if (!text.ok) throw new Error('send');
    await vote(s, live.id, 'binh', ['o1']);
    await s.messages.retract(retracted.id, 'an', null, NOW);

    const retractedNow = await s.messages.findById(retracted.id);
    if (!retractedNow.ok) throw new Error('missing');
    const stored = [live, retractedNow.value, text.value];
    const asBinh = await loadPollViews(s.ports, stored, 'binh');
    expect(asBinh.ok && [...asBinh.value.keys()]).toEqual([live.id]);
    expect(asBinh.ok && asBinh.value.get(live.id)?.options[0]?.mine).toBe(true);
    const asChi = await loadPollViews(s.ports, stored, 'chi');
    expect(asChi.ok && asChi.value.get(live.id)?.options[0]).toMatchObject({ count: 1, mine: false });
  });

  it('is empty, without a query, when the page has no poll or the port is absent', async () => {
    const s = setup();
    const poll = await createPoll(s);
    expect((await loadPollViews({ polls: undefined }, [poll], 'binh')).ok).toBe(true);
    const none = await loadPollViews(s.ports, [], 'binh');
    expect(none.ok && none.value.size).toBe(0);
  });
});
