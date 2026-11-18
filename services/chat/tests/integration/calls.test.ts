import { describe, expect, it } from 'vitest';
import {
  ok,
  uuidv7,
  systemClock,
  createMemoryRateCounter,
  createRateLimiter,
  type AppError,
  type Result,
} from '@ott/kernel';
import { createAccountErasureStore } from '@chat/adapters/outbound/store/account-erasure-store.js';
import { createBlockChecker } from '@chat/adapters/outbound/store/block-checker.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { createHandler } from '@chat/entrypoints/ws/main.js';
import { eraseAccount } from '@chat/application/erase-account.js';
import { logCall } from '@chat/application/log-call.js';
import type { ConnectionPoster } from '@chat/application/ports.js';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import { createCallRouteCache } from '@chat/application/relay-call-signal.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import { FakeConnectionRepository } from '@chat/tests/unit/fakes.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestGroupConversation,
  db,
  sql,
  testUserId,
} from './support.js';

/**
 * 1-1 calls (FR-14, D-153) against real Postgres: what the fakes cannot prove —
 * that the relay's membership, direct-key and block checks read the real
 * `chat.*` tables, that the call log is one transaction with `callId` as its
 * idempotency key (`client_msg_id`'s unique index), and that it reads back as a
 * system message through the repository every reader uses.
 *
 * Connections and the poster are in memory: DynamoDB and API Gateway are not what
 * is under test, and the socket entrypoint is the real `createHandler`.
 */

const messages = createMessageRepository(db);
const transaction = createTransactionRunner(db);
const blocks = createBlockChecker(db);
const logPorts = { transaction, blocks, clock: systemClock };

/** A direct conversation between two fresh users, both live members. */
async function pair() {
  const an = testUserId();
  const binh = testUserId();
  const conversation = await createTestDirectConversation({ directKey: directKeyFor(an, binh) });
  await addTestMember(conversation.id, an);
  await addTestMember(conversation.id, binh);
  return { an, binh, conversationId: conversation.id };
}

const callRows = (conversationId: string) =>
  sql<{ client_msg_id: string; sender_id: string; system_event: Record<string, unknown> }[]>`
    select client_msg_id, sender_id, system_event from chat.messages
     where conversation_id = ${conversationId} and kind = 'system'`;

describe('the call log (FR-14.2)', () => {
  it('writes one system message whose client_msg_id is the callId, and reads it back as a call_ended event', async () => {
    const { an, conversationId } = await pair();
    const callId = uuidv7();

    const result = await logCall(logPorts, {
      conversationId,
      callerId: an,
      callId,
      media: 'video',
      outcome: 'completed',
      durationSec: 192,
    });
    expect(result.ok).toBe(true);

    const rows = await callRows(conversationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.client_msg_id).toBe(callId);
    expect(rows[0]?.sender_id).toBe(an);
    expect(rows[0]?.system_event).toEqual({
      type: 'call_ended',
      actorId: an,
      callId,
      media: 'video',
      outcome: 'completed',
      durationSec: 192,
    });

    const history = await messages.historyBefore(conversationId, null, 0, 10);
    if (!history.ok) throw new Error(history.error.message);
    expect(history.value[0]?.system).toEqual(rows[0]?.system_event);
  });

  it('is idempotent on callId across retries — the second write finds the first and adds nothing', async () => {
    const { an, conversationId } = await pair();
    const input = {
      conversationId,
      callerId: an,
      callId: uuidv7(),
      media: 'voice' as const,
      outcome: 'missed' as const,
      durationSec: 0,
    };

    const results = await Promise.all([logCall(logPorts, input), logCall(logPorts, input)]);
    const sequential = await logCall(logPorts, input);

    expect(sequential.ok).toBe(true);
    // Racing writers may see the unique index refuse one of them; what matters is one row.
    expect(results.some((r) => r.ok)).toBe(true);
    expect(await callRows(conversationId)).toHaveLength(1);
  });

  it('refuses a group, a non-member and a block, and writes nothing', async () => {
    const { an, binh, conversationId } = await pair();
    const group = await createTestGroupConversation({ ownerId: an });
    await addTestMember(group.id, an);
    const stranger = testUserId();
    const base = { media: 'voice' as const, outcome: 'missed' as const, durationSec: 0 };

    expect(
      (await logCall(logPorts, { ...base, conversationId: group.id, callerId: an, callId: uuidv7() })).ok,
    ).toBe(false);
    expect(
      (await logCall(logPorts, { ...base, conversationId, callerId: stranger, callId: uuidv7() })).ok,
    ).toBe(false);

    await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${binh}, ${an}, now())`;
    const blocked = await logCall(logPorts, { ...base, conversationId, callerId: an, callId: uuidv7() });
    expect(blocked.ok).toBe(false);

    expect(await callRows(conversationId)).toHaveLength(0);
    expect(await callRows(group.id)).toHaveLength(0);
  });
});

describe('account deletion and the call log (FR-1.12, D-147)', () => {
  it("leaves a deleted caller's call_ended line standing: ids only, the name is the scrubbed one", async () => {
    const { an, binh, conversationId } = await pair();
    await sql`insert into chat.users (id, display_name, profile_at) values (${an}, 'An Nguyen', now())`;
    const callId = uuidv7();
    await logCall(logPorts, {
      conversationId,
      callerId: an,
      callId,
      media: 'voice',
      outcome: 'completed',
      durationSec: 61,
    });

    const erased = await eraseAccount(
      {
        transaction,
        erasure: createAccountErasureStore(db),
        connections: new FakeConnectionRepository(),
        clock: systemClock,
      },
      { userId: an },
    );
    expect(erased.ok).toBe(true);

    // The line is still in the conversation — a call is history the other person keeps (GLOSSARY "Account deletion").
    const rows = await callRows(conversationId);
    expect(rows).toHaveLength(1);
    // It carries ids, never a name, so there is nothing in the payload to scrub…
    expect(JSON.stringify(rows[0]?.system_event)).not.toContain('An Nguyen');
    expect(rows[0]?.system_event).toMatchObject({ type: 'call_ended', actorId: an, callId });
    // …and the name a reader resolves for the caller is now "Deleted user".
    const history = await messages.historyBefore(conversationId, null, 0, 10);
    if (!history.ok) throw new Error(history.error.message);
    expect(history.value[0]?.senderDisplayName).toBe('Deleted user');
    // The other person can still read it; the deleted one has no membership left to read through.
    const live =
      await sql`select 1 from chat.conversation_members where conversation_id = ${conversationId} and user_id = ${binh} and deleted_at is null`;
    expect(live).toHaveLength(1);
  });
});

describe('the socket relay (FR-14.1) through the real $default route', () => {
  class RecordingPoster implements ConnectionPoster {
    readonly posted: { connectionId: string; frame: SocketFrame }[] = [];
    async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
      this.posted.push({ connectionId, frame });
      return ok(undefined);
    }
  }

  const CALL_ID = '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11';
  const frame = (conversationId: string, signal: unknown) =>
    JSON.stringify({ type: 'call', conversationId, callId: CALL_ID, signal });

  async function world() {
    const world = await pair();
    const connections = new FakeConnectionRepository();
    const poster = new RecordingPoster();
    const handler = createHandler({
      connections,
      memberships: createMembershipRepository(db),
      conversations: createConversationRepository(db),
      blocks,
      callRoutes: createCallRouteCache(() => Date.now()),
      poster,
      frameGuard: createRateLimiter({
        counter: createMemoryRateCounter(),
        clock: systemClock,
        rules: CHAT_RATE_DEFAULTS,
      }),
      clock: systemClock,
      verifyAccessToken: async (token) => ok({ userId: token, email: `${token}@example.com` }),
    });
    const connect = async (user: string, connectionId: string) => {
      const response = await handler({
        requestContext: { routeKey: '$connect', connectionId },
        queryStringParameters: { token: user },
      });
      expect(response.statusCode).toBe(200);
    };
    const send = (connectionId: string, body: string) =>
      handler({ requestContext: { routeKey: '$default', connectionId }, body });
    await connect(world.an, 'conn-an');
    await connect(world.binh, 'conn-binh');
    return { ...world, poster, send, connect };
  }

  it('rings the other person of a direct conversation, naming the sender from the connection', async () => {
    const { conversationId, an, send, poster } = await world();

    const response = await send('conn-an', frame(conversationId, { kind: 'invite', media: 'voice' }));

    expect(response.statusCode).toBe(200);
    expect(poster.posted).toEqual([
      {
        connectionId: 'conn-binh',
        frame: {
          type: 'call',
          conversationId,
          callId: CALL_ID,
          fromUserId: an,
          signal: { kind: 'invite', media: 'voice' },
        },
      },
    ]);
  });

  it('a blocked pair cannot ring: the caller is told, the callee hears nothing', async () => {
    const { conversationId, an, binh, send, poster } = await world();
    await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${binh}, ${an}, now())`;

    await send('conn-an', frame(conversationId, { kind: 'invite', media: 'voice' }));

    expect(poster.posted).toHaveLength(1);
    expect(poster.posted[0]?.connectionId).toBe('conn-an');
    expect(poster.posted[0]?.frame).toMatchObject({ signal: { kind: 'unavailable', reason: 'blocked' } });
  });

  it('a person who is not in the conversation cannot signal into it', async () => {
    const { conversationId, send, poster, connect } = await world();
    const outsider = testUserId();
    await connect(outsider, 'conn-outsider');

    await send('conn-outsider', frame(conversationId, { kind: 'invite', media: 'voice' }));
    await send('conn-outsider', frame(conversationId, { kind: 'offer', sdp: 'v=0' }));

    expect(poster.posted).toEqual([]);
  });

  it('a conversation the sender left no longer reaches anyone', async () => {
    const { conversationId, an, send, poster } = await world();
    await sql`update chat.conversation_members set deleted_at = now() where conversation_id = ${conversationId} and user_id = ${an}`;

    await send('conn-an', frame(conversationId, { kind: 'invite', media: 'voice' }));

    expect(poster.posted).toEqual([]);
  });

  it('never writes an SDP anywhere: a whole signalling exchange leaves no row in chat', async () => {
    const { conversationId, send } = await world();
    const before = await sql<
      { n: string }[]
    >`select count(*) as n from chat.messages where conversation_id = ${conversationId}`;

    await send('conn-an', frame(conversationId, { kind: 'invite', media: 'voice' }));
    await send('conn-an', frame(conversationId, { kind: 'offer', sdp: 'v=0 secret-sdp' }));
    await send('conn-binh', frame(conversationId, { kind: 'answer', sdp: 'v=0 secret-answer' }));
    await send('conn-an', frame(conversationId, { kind: 'hangup' }));

    const after = await sql<
      { n: string }[]
    >`select count(*) as n from chat.messages where conversation_id = ${conversationId}`;
    expect(after[0]?.n).toBe(before[0]?.n);
    const leaked =
      await sql`select 1 from chat.messages where body like '%secret-%' or system_event::text like '%secret-%'`;
    expect(leaked).toHaveLength(0);
  });
});
