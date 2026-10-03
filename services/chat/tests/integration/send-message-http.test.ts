import { describe, expect, it } from 'vitest';
import { ok } from '@ott/kernel';
import type { HttpRequest } from '@ott/platform/http';
import { getMessages, postMessages } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createIsAdmin } from '@chat/adapters/outbound/store/is-admin.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import type { MessageDto, MessagePageDto } from '@chat/contract/api/message.js';
import { addTestMember, createTestGroupConversation, createTestProfile, db } from './support.js';

/**
 * The HTTP boundary and real Postgres, in one process — the gate this service
 * did not have.
 *
 * ### Why this file exists
 *
 * Every other test here sits on one side of a line. The handler tests
 * (`tests/unit/adapters/inbound/http/`) drive `postMessages` against fake
 * repositories, so they prove the handler's *logic* and ask Postgres nothing.
 * The repository tests (`message-repository.test.ts`) drive real SQL, but
 * they call the repository directly and so never see the request parsing in
 * front of it. Nothing ran the two together.
 *
 * That gap is not theoretical. `translate/request.ts` typed `clientMsgId` as
 * `z.string().min(1)` while `chat.messages.client_msg_id` is `uuid not null`,
 * and the two disagreed for the whole life of the endpoint:
 *
 * - every unit test passed, because the fake repository stored whatever string
 *   it was handed;
 * - every integration test passed, because each one generated a real `uuidv7()`
 *   before calling the repository;
 * - and `POST /conversations/:id/messages` with `clientMsgId: "client-1"`
 *   answered **500**, having reached Postgres and come back
 *   `22P02 invalid input syntax for type uuid`, with the whole failing INSERT
 *   in the message.
 *
 * That is `docs/ops/servant-findings.md`'s recurring shape again — correct at
 * both ends, wrong in the link between them — and no gate could see it because
 * no gate ran both ends at once. T13 found it while adding
 * `senderDisplayName` (the new `returning` expression made the echoed SQL
 * longer, which made a pre-existing failure look like a new one), and this is
 * the test that makes it visible next time.
 *
 * **Keep new assertions here about the seam**, not about handler logic or SQL —
 * both already have a better home. What belongs here is anything where the
 * boundary's idea of a value and the column's idea of it could drift apart.
 */

/** Real repositories over real Postgres; everything optional is left out, as `make dev` leaves it out. */
const depsFor = (callerId: string): ChatDeps => ({
  conversations: createConversationRepository(db),
  memberships: createMembershipRepository(db),
  messages: createMessageRepository(db),
  transaction: createTransactionRunner(db),
  isAdmin: createIsAdmin(db),
  clock: { now: () => new Date() },
  // The one fake: a token is not what this file is about, and minting a real
  // one would tie the test to Supabase's signing key for no gain.
  verifyAccessToken: async () => ok({ userId: callerId, email: 'caller@example.test' }),
});

const request = (conversationId: string, body: unknown): HttpRequest => ({
  headers: { authorization: 'Bearer test' },
  params: { id: conversationId },
  query: {},
  body,
});

/** A group the caller is a live member of, and the name identity has for them. */
const aConversationWithACaller = async (displayName: string) => {
  const caller = await createTestProfile({ displayName });
  const { id } = await createTestGroupConversation();
  await addTestMember(id, caller.id);
  return { conversationId: id, caller };
};

describe('POST /conversations/:id/messages, through the handler, against real Postgres', () => {
  it('sends a message and answers 201 with the sender name resolved (T13)', async () => {
    const { conversationId, caller } = await aConversationWithACaller('Nguyễn Hoàng Phú');

    const response = await postMessages(
      depsFor(caller.id),
      request(conversationId, {
        kind: 'text',
        body: 'xin chào',
        clientMsgId: crypto.randomUUID(),
      }),
    );

    expect(response.status).toBe(201);
    const message = response.body as MessageDto;
    expect(message.body).toBe('xin chào');
    // The field this release adds, asserted where a browser would see it —
    // not at the repository, which is the only place it had been asserted.
    expect(message.senderDisplayName).toBe('Nguyễn Hoàng Phú');
  });

  it('answers 400, never 500, for a clientMsgId the column could not store', async () => {
    // The regression this file exists for. Before T13 this reached Postgres and
    // came back 500 with the INSERT in the body; a 500 here means the boundary
    // has drifted from the column again.
    const { conversationId, caller } = await aConversationWithACaller('Trần Thị Bình');

    const response = await postMessages(
      depsFor(caller.id),
      request(conversationId, { kind: 'text', body: 'hi', clientMsgId: 'client-1' }),
    );

    expect(response.status).toBe(400);
  });

  it('what the send returns is what the history read returns — one message, one shape', async () => {
    // The two routes build their DTO from different statements: an
    // `insert … returning` with a correlated subquery, and a `select` with a
    // `left join`. They are allowed to differ in `reactions` and nothing else,
    // so a name that resolved on one path and not the other would show up here.
    const { conversationId, caller } = await aConversationWithACaller('Lê Văn Cường');

    const sent = await postMessages(
      depsFor(caller.id),
      request(conversationId, { kind: 'text', body: 'một', clientMsgId: crypto.randomUUID() }),
    );
    const history = await getMessages(depsFor(caller.id), {
      headers: { authorization: 'Bearer test' },
      params: { id: conversationId },
      query: { limit: '10' },
      body: undefined,
    });

    expect(sent.status).toBe(201);
    expect(history.status).toBe(200);
    const posted = sent.body as MessageDto;
    const fetched = (history.body as MessagePageDto).items.find((m) => m.id === posted.id);
    expect(fetched).toEqual(posted);
    expect(fetched?.senderDisplayName).toBe('Lê Văn Cường');
  });

  it('a sender identity has no profile row for still sends, with a null name', async () => {
    // No foreign key to `identity.profiles` (D-104), so this is a real caller
    // the repository's `left join` has to tolerate.
    const { id: conversationId } = await createTestGroupConversation();
    const stranger = crypto.randomUUID();
    await addTestMember(conversationId, stranger);

    const response = await postMessages(
      depsFor(stranger),
      request(conversationId, { kind: 'text', body: 'ai đó', clientMsgId: crypto.randomUUID() }),
    );

    expect(response.status).toBe(201);
    expect((response.body as MessageDto).senderDisplayName).toBeNull();
  });
});
