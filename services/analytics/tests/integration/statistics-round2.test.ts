import { describe, expect, it } from 'vitest';
import type { AnalyticsMessageSent, RolledUpEvent } from '@analytics/application/ports.js';
import type { MessageFacts } from '@analytics/domain/message-facts.js';
import { createAnalyticsWriter } from '@analytics/adapters/outbound/store/analytics-writer.js';
import { createMembershipChurnReader } from '@analytics/adapters/outbound/store/membership-churn-reader.js';
import { createMyActivityReader } from '@analytics/adapters/outbound/store/my-activity-reader.js';
import { addConversation, db, randomDay, randomId, sql } from './support.js';

const writer = createAnalyticsWriter(db);
const reader = createMyActivityReader(db);
const churnReader = createMembershipChurnReader(db);

/**
 * Statistics round 2 (D-150) against the real database: events go in through
 * the real writer and come out through the real readers, so what is proved is
 * the pair — including the two properties a unit fake cannot show: that every
 * new figure rides the same transaction as the claim (a replay moves nothing),
 * and that "received" is derived at read time, with no row written per recipient.
 */
const nextDay = (day: string, by = 1): string => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

const noFacts: MessageFacts = {
  isReply: false,
  forwarded: false,
  mentionedUserIds: [],
  mediaBytes: 0,
  membership: null,
};

const message = (
  over: Partial<AnalyticsMessageSent> & { conversationId: string; senderId: string; day: string },
): AnalyticsMessageSent => {
  const { day, ...rest } = over;
  return {
    eventId: randomId(),
    occurredAt: `${day}T10:00:00.000Z`,
    type: 'MessageSent',
    messageId: randomId(),
    kind: 'text',
    preview: 'hi',
    ...rest,
  };
};

const must = async (event: RolledUpEvent): Promise<void> => {
  const result = await writer.apply(event);
  if (!result.ok) throw new Error(`apply failed: ${result.error.message}`);
};

const activity = async (userId: string, from: string, to: string) => {
  const result = await reader.myActivity(userId, { from, to });
  if (!result.ok) throw new Error('myActivity failed');
  return result.value;
};

const userRow = async (day: string, userId: string) => {
  const [row] = await sql`
    select messages_sent::int as messages_sent, reply_count::int as reply_count,
           forward_count::int as forward_count, mention_count::int as mention_count,
           media_bytes::text as media_bytes, h09, h10, h23
      from analytics.daily_user_activity where day = ${day} and user_id = ${userId}`;
  return row;
};

describe('B — replies, forwards, mentions and media bytes ride the existing upsert', () => {
  it('one message adds every figure to the sender row; a replay changes none of them', async () => {
    const day = randomDay();
    const sender = randomId();
    const event = message({
      day,
      conversationId: randomId(),
      senderId: sender,
      kind: 'image',
      facts: {
        isReply: true,
        forwarded: true,
        mentionedUserIds: [randomId(), randomId()],
        mediaBytes: 4_000_000_000, // beyond int4: the column must be bigint
        membership: null,
      },
    });

    expect(await writer.apply(event)).toEqual({ ok: true, value: 'applied' });
    const first = await userRow(day, sender);
    expect(await writer.apply(event)).toEqual({ ok: true, value: 'duplicate' });

    expect(first).toMatchObject({
      messages_sent: 1,
      reply_count: 1,
      forward_count: 1,
      mention_count: 2,
      media_bytes: '4000000000',
    });
    expect(await userRow(day, sender)).toEqual(first);
  });

  it('accumulates over several messages and reads back as engagement totals and a bytes-per-day series', async () => {
    const d1 = randomDay();
    const d2 = nextDay(d1);
    const sender = randomId();
    const conversationId = randomId();
    const facts = (over: Partial<MessageFacts>): MessageFacts => ({ ...noFacts, ...over });
    await must(message({ day: d1, conversationId, senderId: sender, facts: facts({ isReply: true }) }));
    await must(
      message({
        day: d1,
        conversationId,
        senderId: sender,
        kind: 'document',
        facts: facts({ mediaBytes: 1000 }),
      }),
    );
    await must(
      message({
        day: d2,
        conversationId,
        senderId: sender,
        facts: facts({ forwarded: true, isReply: true }),
      }),
    );

    const mine = await activity(sender, d1, d2);

    expect(mine.engagement).toEqual({
      repliesSent: 2,
      forwardsSent: 1,
      mentionsMade: 0,
      mediaBytesSent: 1000,
    });
    expect(mine.mediaBytesPerDay).toEqual([{ day: d1, count: 1000 }]);
    expect(mine.totals.messagesSent).toBe(3);
  });
});

describe('C — hour of day', () => {
  it('buckets by the UTC hour and sums the range into 24 slots', async () => {
    const day = randomDay();
    const sender = randomId();
    const conversationId = randomId();
    for (const hour of ['09', '09', '23']) {
      await must(message({ day, conversationId, senderId: sender, occurredAt: `${day}T${hour}:30:00.000Z` }));
    }

    const mine = await activity(sender, day, day);

    expect(mine.hourOfDayUtc).toHaveLength(24);
    expect(mine.hourOfDayUtc[9]).toBe(2);
    expect(mine.hourOfDayUtc[23]).toBe(1);
    expect(mine.hourOfDayUtc.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('a reaction does not land in an hour bucket', async () => {
    const day = randomDay();
    const reactor = randomId();
    await must({
      eventId: randomId(),
      occurredAt: `${day}T05:00:00.000Z`,
      type: 'ReactionAdded',
      messageId: randomId(),
      conversationId: randomId(),
      reactorId: reactor,
      recipientId: randomId(),
      reaction: 'heart',
    });

    const mine = await activity(reactor, day, day);

    expect(mine.hourOfDayUtc.every((count) => count === 0)).toBe(true);
    expect(mine.totals.reactionsGiven).toBe(1);
  });
});

describe('A — sent versus received, and my top conversations', () => {
  it('received = what others sent in conversations I was a member of, on the days I was', async () => {
    const d1 = randomDay();
    const [d2, d3] = [nextDay(d1), nextDay(d1, 2)] as [string, string];
    const [alice, bob, cara, dan] = [randomId(), randomId(), randomId(), randomId()] as const;
    const conversationId = randomId();
    const created: Partial<AnalyticsMessageSent> = {
      kind: 'system',
      preview: '',
      facts: { ...noFacts, membership: { joined: 3, left: 0 } },
    };

    // d1: group of alice, bob, cara. alice sends 3, bob 2, cara 1.
    await must(
      message({ day: d1, conversationId, senderId: alice, memberIds: [alice, bob, cara], ...created }),
    );
    for (const [sender, count] of [
      [alice, 3],
      [bob, 2],
      [cara, 1],
    ] as const) {
      for (let i = 0; i < count; i += 1) {
        await must(message({ day: d1, conversationId, senderId: sender, memberIds: [alice, bob, cara] }));
      }
    }
    // d2: cara leaves, dan joins; bob sends 4.
    await must(
      message({
        day: d2,
        conversationId,
        senderId: alice,
        kind: 'system',
        preview: '',
        memberIds: [alice, bob, dan],
        facts: { ...noFacts, membership: { joined: 1, left: 1 } },
      }),
    );
    for (let i = 0; i < 4; i += 1) {
      await must(message({ day: d2, conversationId, senderId: bob, memberIds: [alice, bob, dan] }));
    }
    // d3: alice sends 1.
    await must(message({ day: d3, conversationId, senderId: alice, memberIds: [alice, bob, dan] }));

    const forAlice = await activity(alice, d1, d3);
    // d1: bob 2 + cara 1 = 3; d2: bob 4; d3: nobody else.
    expect(forAlice.messagesReceived).toBe(7);
    expect(forAlice.receivedPerDay).toEqual([
      { day: d1, count: 3 },
      { day: d2, count: 4 },
    ]);
    expect(forAlice.totals.messagesSent).toBe(4);

    // cara: member d1 and d2 (day-granular: the day she left counts), not d3.
    // d1: alice 3 + bob 2 = 5; d2: bob 4; d3: excluded.
    const forCara = await activity(cara, d1, d3);
    expect(forCara.receivedPerDay).toEqual([
      { day: d1, count: 5 },
      { day: d2, count: 4 },
    ]);

    // dan joined d2: nothing from d1 (pre-join), bob's 4 on d2, alice's 1 on d3.
    const forDan = await activity(dan, d1, d3);
    expect(forDan.receivedPerDay).toEqual([
      { day: d2, count: 4 },
      { day: d3, count: 1 },
    ]);

    // The range is honoured.
    expect((await activity(alice, d3, d3)).messagesReceived).toBe(0);
  });

  it('writes no row per recipient: a 40-member group costs membership rows only on a change', async () => {
    const day = randomDay();
    const conversationId = randomId();
    const members = Array.from({ length: 40 }, () => randomId());
    const [sender] = members as [string];

    await must(message({ day, conversationId, senderId: sender, memberIds: members }));
    const before =
      await sql`select count(*)::int as n from analytics.conversation_members where conversation_id = ${conversationId}`;
    await must(message({ day, conversationId, senderId: sender, memberIds: [...members].reverse() }));
    await must(message({ day, conversationId, senderId: sender, memberIds: members }));

    const after =
      await sql`select count(*)::int as n from analytics.conversation_members where conversation_id = ${conversationId}`;
    expect(before[0]?.n).toBe(40);
    expect(after[0]?.n).toBe(40); // same members, any order: untouched
    // And no user other than the sender has a daily_user_activity row from this.
    const rows =
      await sql`select user_id from analytics.daily_user_activity where day = ${day} and user_id in ${sql(members)}`;
    expect(rows.map((r) => r.user_id)).toEqual([sender]);
  });

  it('an older member list delivered late does not roll the members back', async () => {
    const day = randomDay();
    const conversationId = randomId();
    const [a, b, c] = [randomId(), randomId(), randomId()] as const;
    const at = (time: string) => `${day}T${time}:00.000Z`;

    await must(message({ day, conversationId, senderId: a, memberIds: [a, b, c], occurredAt: at('12:00') }));
    // an earlier snapshot (without c) arrives afterwards
    await must(message({ day, conversationId, senderId: a, memberIds: [a, b], occurredAt: at('11:00') }));

    const open = await sql`
      select user_id from analytics.conversation_members where conversation_id = ${conversationId} and to_day is null`;
    expect(open.map((r) => r.user_id).sort()).toEqual([a, b, c].sort());
  });

  it('a member who leaves and returns on the same day is counted once, not twice', async () => {
    const day = randomDay();
    const conversationId = randomId();
    const [a, b] = [randomId(), randomId()] as const;
    const at = (time: string) => `${day}T${time}:00.000Z`;

    await must(message({ day, conversationId, senderId: a, memberIds: [a, b], occurredAt: at('08:00') }));
    await must(message({ day, conversationId, senderId: a, memberIds: [a], occurredAt: at('09:00') }));
    await must(message({ day, conversationId, senderId: a, memberIds: [a, b], occurredAt: at('10:00') }));

    const forB = await activity(b, day, day);
    expect(forB.messagesReceived).toBe(3); // a's three messages, once each
    const rows =
      await sql`select to_day from analytics.conversation_members where conversation_id = ${conversationId} and user_id = ${b}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.to_day).toBeNull();
  });

  it('ignores a member list that is empty or not uuids, rather than closing everyone', async () => {
    const day = randomDay();
    const conversationId = randomId();
    const [a, b] = [randomId(), randomId()] as const;
    await must(message({ day, conversationId, senderId: a, memberIds: [a, b] }));

    await must(message({ day, conversationId, senderId: a, memberIds: [] }));
    await must(message({ day, conversationId, senderId: a, memberIds: ['user-1', 'user-2'] }));

    const open =
      await sql`select user_id from analytics.conversation_members where conversation_id = ${conversationId} and to_day is null`;
    expect(open).toHaveLength(2);
  });

  it('a replay of a membership-changing event does not touch the members', async () => {
    const day = randomDay();
    const conversationId = randomId();
    const [a, b] = [randomId(), randomId()] as const;
    const event = message({ day, conversationId, senderId: a, memberIds: [a, b] });

    await must(event);
    expect(await writer.apply(event)).toEqual({ ok: true, value: 'duplicate' });

    const rows =
      await sql`select 1 from analytics.conversation_members where conversation_id = ${conversationId}`;
    expect(rows).toHaveLength(2);
  });

  it('my top conversations: busiest first, a group by its name, a direct chat by the other member', async () => {
    const d1 = randomDay();
    const d2 = nextDay(d1);
    const [me, peer] = [randomId(), randomId()] as const;
    const [big, small, dm, gone] = [randomId(), randomId(), randomId(), randomId()] as const;
    await addConversation(big, { name: 'Big group' });
    await addConversation(small, { name: 'Small group' });
    await addConversation(dm, { kind: 'direct', name: null });
    await addConversation(gone, { name: 'Deleted group', deleted: true });
    await sql`insert into analytics.users (id, email, display_name, created_at, profile_at)
              values (${peer}, ${`${peer}@example.test`}, 'Peer Name', now(), now())`;

    const send = async (conversationId: string, day: string, count: number, memberIds: string[]) => {
      for (let i = 0; i < count; i += 1) {
        await must(message({ day, conversationId, senderId: me, memberIds }));
      }
    };
    await send(big, d1, 3, [me, randomId()]);
    await send(big, d2, 2, [me, randomId()]);
    await send(small, d1, 1, [me, randomId()]);
    await send(dm, d2, 4, [me, peer]);
    await send(gone, d1, 9, [me, randomId()]);

    const mine = await activity(me, d1, d2);

    expect(mine.topConversations.map((c) => [c.conversationId, c.kind, c.name, c.messageCount])).toEqual([
      [big, 'group', 'Big group', 5],
      [dm, 'direct', 'Peer Name', 4],
      [small, 'group', 'Small group', 1],
    ]);
    // Someone else's conversations never appear.
    expect((await activity(randomId(), d1, d2)).topConversations).toEqual([]);
  });
});

describe('D — group membership churn from system messages', () => {
  it('counts joins and leaves per day, system-wide, and a replay adds nothing', async () => {
    const day = randomDay();
    const conversationId = randomId();
    const actor = randomId();
    const system = (membership: { joined: number; left: number }) =>
      message({
        day,
        conversationId,
        senderId: actor,
        kind: 'system',
        preview: '',
        facts: { ...noFacts, membership },
      });
    const added = system({ joined: 3, left: 0 });

    await must(added);
    await writer.apply(added);
    await must(system({ joined: 0, left: 1 }));
    // a rename changes nobody and writes nothing
    await must(
      message({ day, conversationId, senderId: actor, kind: 'system', preview: '', facts: noFacts }),
    );

    const result = await churnReader.membershipChurn({ from: day, to: day });
    expect(result).toEqual({ ok: true, value: [{ day, joined: 3, left: 1 }] });
  });

  it('a system message counts no message for anyone', async () => {
    const day = randomDay();
    const actor = randomId();
    await must(
      message({
        day,
        conversationId: randomId(),
        senderId: actor,
        kind: 'system',
        preview: '',
        facts: { ...noFacts, membership: { joined: 1, left: 0 } },
      }),
    );

    expect(await userRow(day, actor)).toBeUndefined();
  });
});
