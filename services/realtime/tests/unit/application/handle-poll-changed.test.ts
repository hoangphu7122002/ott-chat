import { describe, expect, it } from 'vitest';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { PollDto } from '@chat/contract/api/poll.js';
import type { PollChangedEvent } from '@chat/contract/events/poll-changed.js';
import { parseEventBody } from '@realtime/adapters/inbound/sqs/translate.js';
import { processRecord } from '@realtime/adapters/inbound/sqs/handlers.js';
import { handlePollChanged } from '@realtime/application/handle-poll-changed.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-06-01T10:00:00Z');

const emptyPoll = (over: Partial<PollDto> = {}): PollDto => ({
  multiple: false,
  anonymous: false,
  options: [
    { id: 'o1', text: 'Pho', count: 0, mine: false },
    { id: 'o2', text: 'Bun', count: 0, mine: false },
  ],
  voterCount: 0,
  ...over,
});

const message = (poll: PollDto | undefined): MessageDto => ({
  id: 'msg-1',
  conversationId: 'conv-1',
  senderId: 'user-1',
  senderDisplayName: 'An',
  kind: 'poll',
  body: 'Lunch?',
  clientMsgId: 'c1',
  seq: 1,
  createdAt: NOW.toISOString(),
  ...(poll === undefined ? {} : { poll }),
});

const event = (over: Partial<PollChangedEvent> = {}): PollChangedEvent => ({
  type: 'PollChanged',
  eventId: 'event-1',
  occurredAt: NOW.toISOString(),
  messageId: 'msg-1',
  conversationId: 'conv-1',
  actorId: 'user-2',
  change: 'voted',
  message: message(emptyPoll()),
  votes: [
    { userId: 'user-1', optionId: 'o1' },
    { userId: 'user-2', optionId: 'o1' },
    { userId: 'user-3', optionId: 'o2' },
  ],
  memberIds: ['user-1', 'user-2', 'user-3'],
  ...over,
});

const makeDeps = (failing: readonly string[] = []) => ({
  events: new FakeEventStore(),
  connections: new FakeConnectionRepository([
    { userId: 'user-1', connectionId: 'conn-1', connectedAt: NOW },
    { userId: 'user-2', connectionId: 'conn-2', connectedAt: NOW },
    { userId: 'user-3', connectionId: 'conn-3', connectedAt: NOW },
    { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
  ]),
  poster: new FakeConnectionPoster(new Set(failing)),
});

const frameFor = (deps: ReturnType<typeof makeDeps>, connectionId: string) =>
  deps.poster.posted.find((p) => p.connectionId === connectionId)?.frame;

describe('handlePollChanged (FR-5.17, D-179)', () => {
  it('announces the WHOLE tally to every member and only them, with `mine` per recipient', async () => {
    const deps = makeDeps();
    const result = await handlePollChanged(deps, event());
    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-1', 'conn-2', 'conn-3']);

    const forUser2 = frameFor(deps, 'conn-2');
    expect(forUser2).toMatchObject({ type: 'poll', conversationId: 'conv-1', messageId: 'msg-1' });
    expect(forUser2?.type === 'poll' && forUser2.poll.options.map((o) => [o.count, o.mine])).toEqual([
      [2, true],
      [1, false],
    ]);
    const forUser3 = frameFor(deps, 'conn-3');
    expect(forUser3?.type === 'poll' && forUser3.poll.options.map((o) => [o.count, o.mine])).toEqual([
      [2, false],
      [1, true],
    ]);
    expect(forUser3?.type === 'poll' && forUser3.poll.voterCount).toBe(3);
  });

  it('on an anonymous poll no frame carries who voted', async () => {
    const deps = makeDeps();
    await handlePollChanged(deps, event({ message: message(emptyPoll({ anonymous: true })) }));
    for (const { frame } of deps.poster.posted) {
      expect(frame.type).toBe('poll');
      if (frame.type !== 'poll') continue;
      for (const option of frame.poll.options) expect(option).not.toHaveProperty('voterIds');
    }
    const raw = JSON.stringify(deps.poster.posted.map((p) => p.frame));
    // user-3 voted o2; nobody but user-3 may learn that (the counts are all a frame has).
    expect(raw).not.toContain('voterIds');
  });

  it('carries the close in the frame (closedAt), so the buttons disable at once', async () => {
    const deps = makeDeps();
    await handlePollChanged(
      deps,
      event({ change: 'closed', message: message(emptyPoll({ closedAt: NOW.toISOString() })) }),
    );
    const frame = frameFor(deps, 'conn-1');
    expect(frame?.type === 'poll' && frame.poll.closedAt).toBe(NOW.toISOString());
  });

  it('claims the event first: a redelivery announces nothing more (D-56)', async () => {
    const deps = makeDeps();
    await handlePollChanged(deps, event());
    const first = deps.poster.posted.length;
    await handlePollChanged(deps, event());
    expect(deps.poster.posted.length).toBe(first);
  });

  it('acknowledges and ignores a thin event, or one whose poll was retracted', async () => {
    const { votes: _votes, ...withoutVotes } = event();
    const { memberIds: _members, ...withoutMembers } = event();
    const { message: _message, ...withoutMessage } = event();
    void [_votes, _members, _message];
    for (const thin of [
      withoutVotes,
      withoutMembers,
      withoutMessage,
      event({ message: message(undefined) }),
    ]) {
      const deps = makeDeps();
      const result = await handlePollChanged(deps, { ...thin, eventId: Math.random().toString() });
      expect(result.ok).toBe(true);
      expect(deps.poster.posted).toHaveLength(0);
    }
  });

  it('forgets a connection it cannot post to, and a failed lookup is a failure', async () => {
    const deps = makeDeps(['conn-2']);
    await handlePollChanged(deps, event());
    expect(deps.connections.forgotten).toEqual(['conn-2']);

    const broken = makeDeps();
    broken.connections.fail();
    expect((await handlePollChanged(broken, event({ eventId: 'event-2' }))).ok).toBe(false);
  });
});

describe('the SQS path', () => {
  it('parses a PollChanged body, and processRecord announces it', async () => {
    const body = JSON.stringify(event());
    const parsed = parseEventBody(body);
    expect(parsed).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'PollChanged', change: 'voted' }),
    });

    const deps = makeDeps();
    expect((await processRecord(deps, body)).ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(3);
  });

  it('rejects a PollChanged with an unknown change, and still parses MessageSent of kind poll', () => {
    expect(parseEventBody(JSON.stringify({ ...event(), change: 'deleted' })).ok).toBe(false);
    const sent = parseEventBody(
      JSON.stringify({
        type: 'MessageSent',
        eventId: 'e1',
        occurredAt: NOW.toISOString(),
        messageId: 'm1',
        conversationId: 'c1',
        senderId: 's1',
        kind: 'poll',
        preview: 'Poll: Lunch?',
      }),
    );
    expect(sent.ok).toBe(true);
  });
});
