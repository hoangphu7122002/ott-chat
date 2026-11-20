import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createPollRepository } from '@chat/adapters/outbound/store/poll-repository.js';
import type { PollDraft } from '@chat/domain/poll.js';
import { createPoll } from '@chat/domain/poll.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestProfile,
  db,
  sql,
  testUserId,
} from './support.js';

const messages = createMessageRepository(db);
const polls = createPollRepository(db);
const enrich = createEventEnricher(db);

const NOW = new Date();

/** A real poll message, through the real `send`, so the `poll` column round-trips. */
const sendPoll = async (draft: Partial<PollDraft> = {}, senderId = testUserId()) => {
  const { id: conversationId } = await createTestGroupConversation();
  const definition = createPoll({ options: ['Pho', 'Bun', 'Com'], ...draft }, NOW);
  if (!definition.ok) throw new Error(definition.error.message);
  const sent = await messages.send(
    conversationId,
    senderId,
    { value: 'poll' },
    'Lunch?',
    uuidv7(),
    NOW,
    null,
    null,
    null,
    [],
    definition.value,
  );
  if (!sent.ok) throw new Error(sent.error.message);
  return { conversationId, messageId: sent.value.id, message: sent.value, senderId };
};

const rowsOf = async (messageId: string, voterId: string) =>
  sql<{ option_id: string; deleted_at: Date | null }[]>`
    select option_id, deleted_at from chat.poll_votes
     where message_id = ${messageId} and voter_id = ${voterId} order by option_id`;

const liveOptions = async (messageId: string, voterId: string): Promise<string[]> =>
  (await rowsOf(messageId, voterId)).filter((row) => row.deleted_at === null).map((row) => row.option_id);

describe('a poll message round-trips through chat.messages (FR-5.17)', () => {
  it('stores the definition in `poll` and reads it back through findById and history', async () => {
    const { conversationId, messageId, message } = await sendPoll({ multiple: true, anonymous: true });
    expect(message.kind.value).toBe('poll');
    expect(message.body).toBe('Lunch?');
    expect(message.poll).toMatchObject({ multiple: true, anonymous: true, closesAt: null, closedAt: null });
    expect(message.poll?.options.map((o) => o.id)).toEqual(['o1', 'o2', 'o3']);

    const found = await messages.findById(messageId);
    expect(found.ok && found.value.poll?.options[1]).toEqual({ id: 'o2', text: 'Bun' });

    const history = await messages.historyBefore(conversationId, null, 0, 10);
    expect(history.ok && history.value[0]?.poll?.multiple).toBe(true);
  });

  it('keeps a scheduled close time', async () => {
    const closesAt = new Date(NOW.getTime() + 3_600_000);
    const { message } = await sendPoll({ closesAt });
    expect(message.poll?.closesAt?.toISOString()).toBe(closesAt.toISOString());
  });

  it('a non-poll message has no poll', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sent = await messages.send(conversationId, testUserId(), { value: 'text' }, 'hi', uuidv7(), NOW);
    expect(sent.ok && sent.value.poll).toBeUndefined();
  });

  it('a resend of the same clientMsgId returns the same poll, not a second one', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const definition = createPoll({ options: ['A', 'B'] }, NOW);
    if (!definition.ok) throw new Error('poll');
    const clientMsgId = uuidv7();
    const args = [
      { value: 'poll' } as const,
      'Q?',
      clientMsgId,
      NOW,
      null,
      null,
      null,
      [],
      definition.value,
    ] as const;
    const first = await messages.send(conversationId, testUserId(), ...args);
    const second = await messages.send(conversationId, testUserId(), ...args);
    expect(first.ok && second.ok && first.value.id === second.value.id).toBe(true);
  });
});

describe("the poll repository: setVotes replaces the voter's whole choice (FR-5.17, D-105)", () => {
  it('inserts, changes and withdraws', async () => {
    const { messageId } = await sendPoll();
    const voter = testUserId();

    expect((await polls.setVotes(messageId, voter, ['o1'], NOW)).ok).toBe(true);
    expect(await liveOptions(messageId, voter)).toEqual(['o1']);

    expect((await polls.setVotes(messageId, voter, ['o3'], NOW)).ok).toBe(true);
    expect(await liveOptions(messageId, voter)).toEqual(['o3']);

    expect((await polls.setVotes(messageId, voter, [], NOW)).ok).toBe(true);
    expect(await liveOptions(messageId, voter)).toEqual([]);
  });

  it('withdrawn votes are soft-deleted, not removed, and a re-vote revives the same row (no unique violation)', async () => {
    const { messageId } = await sendPoll();
    const voter = testUserId();
    await polls.setVotes(messageId, voter, ['o2'], NOW);
    await polls.setVotes(messageId, voter, ['o1'], NOW);

    const afterChange = await rowsOf(messageId, voter);
    expect(afterChange.map((r) => [r.option_id, r.deleted_at !== null])).toEqual([
      ['o1', false],
      ['o2', true],
    ]);

    const back = await polls.setVotes(messageId, voter, ['o2'], NOW);
    expect(back.ok).toBe(true);
    expect((await rowsOf(messageId, voter)).map((r) => [r.option_id, r.deleted_at !== null])).toEqual([
      ['o1', true],
      ['o2', false],
    ]);
  });

  it('is idempotent: the same call twice leaves one row', async () => {
    const { messageId } = await sendPoll();
    const voter = testUserId();
    await polls.setVotes(messageId, voter, ['o1', 'o2'], NOW);
    await polls.setVotes(messageId, voter, ['o1', 'o2'], NOW);
    expect(await liveOptions(messageId, voter)).toEqual(['o1', 'o2']);
    expect((await rowsOf(messageId, voter)).length).toBe(2);
  });

  it('the primary key makes a duplicate (poll, voter, option) impossible at the database', async () => {
    const { messageId } = await sendPoll();
    const voter = testUserId();
    await polls.setVotes(messageId, voter, ['o1'], NOW);
    await expect(
      sql`insert into chat.poll_votes (message_id, voter_id, option_id) values (${messageId}, ${voter}, 'o1')`,
    ).rejects.toMatchObject({ code: '23505' });
  });

  it("serialises two simultaneous changes by one voter: the result is one request's set, never a mix of both", async () => {
    const { messageId } = await sendPoll();
    const voter = testUserId();
    // Two devices of one person tap different options at the same instant on a single-choice poll.
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        polls.setVotes(messageId, voter, [i % 2 === 0 ? 'o1' : 'o2'], NOW),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const live = await liveOptions(messageId, voter);
    expect(live).toHaveLength(1);
    expect(['o1', 'o2']).toContain(live[0]);
  });

  it('many voters at once all count', async () => {
    const { messageId } = await sendPoll();
    const voters = Array.from({ length: 20 }, () => testUserId());
    const results = await Promise.all(
      voters.map((v, i) => polls.setVotes(messageId, v, [`o${(i % 3) + 1}`], NOW)),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const votes = await polls.votesFor([messageId]);
    expect(votes.ok && votes.value.get(messageId)?.length).toBe(20);
  });

  it('answers NOT_FOUND for a missing message and INVALID for one that is not a poll', async () => {
    const missing = await polls.setVotes(uuidv7(), testUserId(), ['o1'], NOW);
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');

    const { id: conversationId } = await createTestGroupConversation();
    const text = await messages.send(conversationId, testUserId(), { value: 'text' }, 'hi', uuidv7(), NOW);
    if (!text.ok) throw new Error('send');
    const result = await polls.setVotes(text.value.id, testUserId(), ['o1'], NOW);
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});

describe('the poll repository: closing (FR-5.17)', () => {
  it('refuses a vote after the creator closed it, under the lock, and keeps the votes already cast', async () => {
    const { messageId } = await sendPoll();
    const voter = testUserId();
    await polls.setVotes(messageId, voter, ['o1'], NOW);
    expect((await polls.close(messageId, NOW)).ok).toBe(true);

    const late = await polls.setVotes(messageId, voter, ['o2'], new Date());
    expect(!late.ok && late.error.code).toBe('CONFLICT');
    expect(await liveOptions(messageId, voter)).toEqual(['o1']);
  });

  it('refuses a vote at or after the scheduled close time', async () => {
    const closesAt = new Date(Date.now() + 5_000);
    const { messageId } = await sendPoll({ closesAt });
    const before = await polls.setVotes(messageId, testUserId(), ['o1'], new Date(closesAt.getTime() - 1));
    expect(before.ok).toBe(true);
    const at = await polls.setVotes(messageId, testUserId(), ['o1'], closesAt);
    expect(!at.ok && at.error.code).toBe('CONFLICT');
  });

  it('close is idempotent and keeps the first close time', async () => {
    const { messageId } = await sendPoll();
    const first = new Date('2026-06-01T10:00:00Z');
    await polls.close(messageId, first);
    await polls.close(messageId, new Date('2026-06-02T10:00:00Z'));
    const found = await messages.findById(messageId);
    expect(found.ok && found.value.poll?.closedAt?.toISOString()).toBe(first.toISOString());
  });

  it('refuses a vote on a retracted poll', async () => {
    const { messageId } = await sendPoll();
    await messages.retract(messageId, testUserId(), null, NOW);
    const result = await polls.setVotes(messageId, testUserId(), ['o1'], NOW);
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});

describe('the poll repository: reads and /sync (FR-5.17, FR-9.3)', () => {
  it('votesFor returns live votes only, per message, in one query', async () => {
    const a = await sendPoll();
    const b = await sendPoll();
    const voter = testUserId();
    await polls.setVotes(a.messageId, voter, ['o1', 'o2'], NOW);
    await polls.setVotes(a.messageId, voter, ['o1'], NOW);
    await polls.setVotes(b.messageId, voter, ['o3'], NOW);

    const result = await polls.votesFor([a.messageId, b.messageId, uuidv7()]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.get(a.messageId)).toEqual([{ userId: voter, optionId: 'o1' }]);
    expect(result.value.get(b.messageId)).toEqual([{ userId: voter, optionId: 'o3' }]);
    expect(result.value.size).toBe(2);
    expect((await polls.votesFor([])).ok).toBe(true);
  });

  it('a vote and a close both bump changed_seq, so an offline client sees them through /sync', async () => {
    const { messageId } = await sendPoll();
    const changedSeq = async (): Promise<number | null> => {
      const rows = await sql<
        { changed_seq: string | null }[]
      >`select changed_seq from chat.messages where id = ${messageId}`;
      const value = rows[0]?.changed_seq;
      return value === undefined || value === null ? null : Number(value);
    };
    expect(await changedSeq()).toBeNull();
    await polls.setVotes(messageId, testUserId(), ['o1'], NOW);
    const afterVote = await changedSeq();
    expect(afterVote).not.toBeNull();
    await polls.close(messageId, NOW);
    expect(await changedSeq()).toBeGreaterThan(afterVote ?? 0);
  });
});

describe('the event enricher for PollChanged (D-129)', () => {
  it('carries the poll definition with no tally, every live vote, and the current members', async () => {
    const creator = await createTestProfile();
    const member = await createTestProfile();
    const { conversationId, messageId } = await sendPoll({ anonymous: true }, creator.id);
    await addTestMember(conversationId, creator.id);
    await addTestMember(conversationId, member.id);
    await polls.setVotes(messageId, member.id, ['o2'], NOW);

    const result = await enrich({
      type: 'PollChanged',
      eventId: uuidv7(),
      occurredAt: NOW.toISOString(),
      messageId,
      conversationId,
      actorId: member.id,
      change: 'voted',
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'PollChanged') return;
    expect(result.value.votes).toEqual([{ userId: member.id, optionId: 'o2' }]);
    expect([...(result.value.memberIds ?? [])].sort()).toEqual([creator.id, member.id].sort());
    expect(result.value.message?.poll).toMatchObject({ anonymous: true, voterCount: 0 });
    expect(result.value.message?.poll?.options.every((o) => o.count === 0)).toBe(true);
  });

  it('a retracted poll carries no poll in the event message', async () => {
    const { conversationId, messageId } = await sendPoll();
    await messages.retract(messageId, testUserId(), null, NOW);
    const result = await enrich({
      type: 'PollChanged',
      eventId: uuidv7(),
      occurredAt: NOW.toISOString(),
      messageId,
      conversationId,
      actorId: testUserId(),
      change: 'closed',
    });
    expect(result.ok && result.value.type === 'PollChanged' && result.value.message?.poll).toBeFalsy();
  });
});
