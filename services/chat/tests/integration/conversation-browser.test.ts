import { describe, expect, it } from 'vitest';
import { appError, ErrorCode, err, fixedClock, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { handleRequest, type VerifyAccessToken } from '@ott/platform/http';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import {
  createConversationBrowser,
  mediaPageQuery,
  searchPageQuery,
} from '@chat/adapters/outbound/store/conversation-browser.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createIsAdmin } from '@chat/adapters/outbound/store/is-admin.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { listMedia, searchMessages, type BrowsePage } from '@chat/application/browse-conversation.js';
import type { GalleryKind } from '@chat/domain/gallery-kind.js';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { MediaGalleryPageDto } from '@chat/contract/api/conversation-browse.js';
import { addTestMember, createTestGroupConversation, db, sql, testUserId } from './support.js';

/**
 * D-123 against real Postgres: the migration's `unaccent` wrapper and both
 * indexes (20260929050000), and the four rules the two reads share — member
 * only, the `joinedAtSeq` floor, retracted never shown, a cursor with no gaps.
 */

const browser = createConversationBrowser(db);
const ports = { memberships: createMembershipRepository(db), browse: browser };

type Kind = 'text' | 'image' | 'video' | 'document';

/** Inserts a message of any kind directly, bypassing every repository. Returns its id and `seq`. */
const insertMessage = async (
  conversationId: string,
  options: { readonly kind?: Kind; readonly body?: string; readonly retracted?: boolean } = {},
): Promise<{ readonly id: string; readonly seq: number }> => {
  const id = uuidv7();
  const kind = options.kind ?? 'text';
  const isMedia = kind !== 'text';
  const rows = await sql<{ seq: string }[]>`
    insert into chat.messages
      (id, conversation_id, sender_id, kind, body, media_key, media_meta, client_msg_id, retracted_at)
    values (
      ${id}, ${conversationId}, ${testUserId()}, ${kind}, ${options.body ?? (isMedia ? '' : `body-${id}`)},
      ${isMedia ? `uploads/${id}/file` : null},
      ${isMedia ? JSON.stringify({ contentType: 'image/webp', sizeBytes: 1 }) : null}::jsonb,
      ${uuidv7()}, ${options.retracted === true ? new Date().toISOString() : null})
    returning seq`;
  const seq = rows[0]?.seq;
  if (seq === undefined) throw new Error('no seq');
  return { id, seq: Number(seq) };
};

const groupWithMember = async (joinedAtSeq = 0) => {
  const convo = await createTestGroupConversation();
  const userId = testUserId();
  await addTestMember(convo.id, userId, { joinedAtSeq });
  return { conversationId: convo.id, userId };
};

const search = async (conversationId: string, callerId: string, query: string) => {
  const result = await searchMessages(ports, { conversationId, callerId, query, beforeSeq: null, limit: 50 });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.items.map((m) => m.id);
};

describe('search in a conversation (D-123)', () => {
  it('"tran" finds "Trần": accent- and case-insensitive', async () => {
    const { conversationId, userId } = await groupWithMember();
    const hit = await insertMessage(conversationId, { body: 'Chào anh Trần Văn Đức' });
    await insertMessage(conversationId, { body: 'nothing to see' });

    expect(await search(conversationId, userId, 'tran')).toEqual([hit.id]);
    expect(await search(conversationId, userId, 'TRẦN')).toEqual([hit.id]);
    expect(await search(conversationId, userId, 'duc')).toEqual([hit.id]);
  });

  it('matches a partial word from its start, and every term must match', async () => {
    const { conversationId, userId } = await groupWithMember();
    const nguyen = await insertMessage(conversationId, { body: 'Nguyễn Thị Minh Khai' });
    const both = await insertMessage(conversationId, { body: 'Nguyễn Văn Trỗi' });

    expect(await search(conversationId, userId, 'ngu')).toEqual([both.id, nguyen.id]);
    expect(await search(conversationId, userId, 'ngu van')).toEqual([both.id]);
    expect(await search(conversationId, userId, 'uyen')).toEqual([]); // not a word start
  });

  it('treats operator characters as separators, never as query syntax', async () => {
    const { conversationId, userId } = await groupWithMember();
    const hit = await insertMessage(conversationId, { body: 'tran & friends' });

    expect(await search(conversationId, userId, "tran:* | !'(")).toEqual([hit.id]);
    expect(await search(conversationId, userId, '&|!')).toEqual([]);
  });

  it('a retracted message never matches, though its row still holds the body (FR-5.6)', async () => {
    const { conversationId, userId } = await groupWithMember();
    await insertMessage(conversationId, { body: 'secret tran', retracted: true });
    const live = await insertMessage(conversationId, { body: 'public tran' });

    expect(await search(conversationId, userId, 'tran')).toEqual([live.id]);
    expect(await search(conversationId, userId, 'secret')).toEqual([]);
  });

  it('a message from before the caller joined never matches (FR-4.3)', async () => {
    const convo = await createTestGroupConversation();
    const old = await insertMessage(convo.id, { body: 'tran before' });
    const userId = testUserId();
    await addTestMember(convo.id, userId, { joinedAtSeq: old.seq });
    const after = await insertMessage(convo.id, { body: 'tran after' });

    expect(await search(convo.id, userId, 'tran')).toEqual([after.id]);
  });

  it('never matches another conversation', async () => {
    const { conversationId, userId } = await groupWithMember();
    const other = await createTestGroupConversation();
    await insertMessage(other.id, { body: 'tran elsewhere' });

    expect(await search(conversationId, userId, 'tran')).toEqual([]);
  });
});

describe('the media gallery (D-123)', () => {
  it('returns only the asked-for kind, newest first', async () => {
    const { conversationId, userId } = await groupWithMember();
    const image1 = await insertMessage(conversationId, { kind: 'image' });
    const video = await insertMessage(conversationId, { kind: 'video' });
    await insertMessage(conversationId, { body: 'text' });
    const doc = await insertMessage(conversationId, { kind: 'document' });
    const image2 = await insertMessage(conversationId, { kind: 'image' });

    const ids = async (kind: string) => {
      const result = await listMedia(ports, {
        conversationId,
        callerId: userId,
        kind,
        beforeSeq: null,
        limit: 50,
      });
      if (!result.ok) throw new Error(result.error.message);
      return result.value.items.map((m) => m.id);
    };

    expect(await ids('image')).toEqual([image2.id, image1.id]);
    expect(await ids('video')).toEqual([video.id]);
    expect(await ids('document')).toEqual([doc.id]);
  });

  it('never shows a retracted attachment, or one from before the caller joined', async () => {
    const convo = await createTestGroupConversation();
    const preJoin = await insertMessage(convo.id, { kind: 'image' });
    const userId = testUserId();
    await addTestMember(convo.id, userId, { joinedAtSeq: preJoin.seq });
    await insertMessage(convo.id, { kind: 'image', retracted: true });
    const live = await insertMessage(convo.id, { kind: 'image' });

    const result = await listMedia(ports, {
      conversationId: convo.id,
      callerId: userId,
      kind: 'image',
      beforeSeq: null,
      limit: 50,
    });
    expect(result.ok && result.value.items.map((m) => m.id)).toEqual([live.id]);
  });
});

describe('the Links tab (FR-5.15, D-170)', () => {
  const links = async (conversationId: string, callerId: string) => {
    const result = await listMedia(ports, {
      conversationId,
      callerId,
      kind: 'link',
      beforeSeq: null,
      limit: 50,
    });
    if (!result.ok) throw new Error(result.error.message);
    return result.value.items.map((m) => m.id);
  };

  it('returns live text messages containing an http(s) URL, newest first', async () => {
    const { conversationId, userId } = await groupWithMember();
    const a = await insertMessage(conversationId, { body: 'see https://example.com/a now' });
    await insertMessage(conversationId, { body: 'no url here, only example.com' });
    await insertMessage(conversationId, { kind: 'image' });
    const b = await insertMessage(conversationId, { body: 'HTTP://UPPER.example/b' });
    expect(await links(conversationId, userId)).toEqual([b.id, a.id]);
  });

  it('skips retracted links and ones from before the caller joined (FR-4.3)', async () => {
    const convo = await createTestGroupConversation();
    const preJoin = await insertMessage(convo.id, { body: 'https://old.example' });
    const userId = testUserId();
    await addTestMember(convo.id, userId, { joinedAtSeq: preJoin.seq });
    await insertMessage(convo.id, { body: 'https://gone.example', retracted: true });
    const live = await insertMessage(convo.id, { body: 'https://live.example' });
    expect(await links(convo.id, userId)).toEqual([live.id]);
  });

  it('refuses a non-member', async () => {
    const { conversationId } = await groupWithMember();
    const result = await listMedia(ports, {
      conversationId,
      callerId: testUserId(),
      kind: 'link',
      beforeSeq: null,
      limit: 50,
    });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('reads the partial index messages_conversation_links_seq_idx', async () => {
    const { conversationId } = await groupWithMember();
    await sql`
      insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
      select gen_random_uuid(), ${conversationId}, gen_random_uuid(), 'text',
             case when g % 100 = 0 then 'link https://x.example/' || g else 'x ' || g end,
             gen_random_uuid()
        from generate_series(1, 1000) g`;
    let plan = '';
    try {
      await sql`analyze chat.messages`;
      const { sql: text, params } = mediaPageQuery(
        db,
        conversationId,
        { value: 'link' },
        1_000_000,
        0,
        31,
      ).toSQL();
      await sql.begin(async (tx) => {
        await tx`set local enable_seqscan = off`;
        const rows = await tx.unsafe(`explain ${text}`, params as never[]);
        plan = rows.map((row) => String(Object.values(row)[0])).join('\n');
      });
    } finally {
      await sql`delete from chat.messages where conversation_id = ${conversationId}`;
    }
    expect(plan).toContain('messages_conversation_links_seq_idx');
  });
});

describe('paging (FR-3.2)', () => {
  /** Follows `nextBeforeSeq` from the newest page to the end; returns every id seen and the page count. */
  const walk = async (
    read: (beforeSeq: number | null) => Promise<Result<BrowsePage, AppError>>,
  ): Promise<{ ids: string[]; pages: number }> => {
    const ids: string[] = [];
    let cursor: number | null = null;
    let pages = 0;
    do {
      const page: Result<BrowsePage, AppError> = await read(cursor);
      if (!page.ok) throw new Error(page.error.message);
      ids.push(...page.value.items.map((m) => m.id));
      cursor = page.value.nextBeforeSeq;
      pages += 1;
    } while (cursor !== null && pages < 10);
    return { ids, pages };
  };

  it('walks every page with no gap and no duplicate, and ends with a null cursor', async () => {
    const { conversationId, userId } = await groupWithMember();
    const images: string[] = [];
    const texts: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      images.push((await insertMessage(conversationId, { kind: 'image' })).id);
      texts.push((await insertMessage(conversationId, { body: `tran ${i}` })).id);
    }

    const gallery = await walk((beforeSeq) =>
      listMedia(ports, { conversationId, callerId: userId, kind: 'image', beforeSeq, limit: 3 }),
    );
    const found = await walk((beforeSeq) =>
      searchMessages(ports, { conversationId, callerId: userId, query: 'tran', beforeSeq, limit: 3 }),
    );

    // Exactly every item, newest first, once each; 3 + 3 + 1 — the last page
    // is short, never followed by an empty one.
    expect(gallery).toEqual({ ids: [...images].reverse(), pages: 3 });
    expect(found).toEqual({ ids: [...texts].reverse(), pages: 3 });
  });

  it('caps the page size rather than refusing it', async () => {
    const { conversationId, userId } = await groupWithMember();
    const result = await listMedia(ports, {
      conversationId,
      callerId: userId,
      kind: 'image',
      beforeSeq: null,
      limit: 10_000,
    });
    expect(result.ok).toBe(true);
  });
});

describe('over HTTP, with the real store', () => {
  const tokens = new Map<string, string>();
  const verifyAccessToken: VerifyAccessToken = async (token) => {
    const userId = tokens.get(token);
    return userId === undefined
      ? err(appError(ErrorCode.Unauthorised, 'unknown token'))
      : ok({ userId, email: `${userId}@example.com` });
  };
  const deps: ChatDeps = {
    conversations: createConversationRepository(db),
    memberships: createMembershipRepository(db),
    messages: createMessageRepository(db),
    transaction: createTransactionRunner(db),
    isAdmin: createIsAdmin(db),
    browse: browser,
    clock: fixedClock(new Date('2026-09-29T00:00:00.000Z')),
    verifyAccessToken,
  };
  const get = (userId: string, path: string, query: Record<string, string>) => {
    const token = `token-${userId}`;
    tokens.set(token, userId);
    return handleRequest(chatApp, deps, {
      method: 'GET',
      path: `/api/v1${path}`,
      headers: { authorization: `Bearer ${token}` },
      query,
      body: undefined,
    });
  };

  it('answers 403 to a non-member, and to a removed member, on both routes', async () => {
    const { conversationId } = await groupWithMember();
    await insertMessage(conversationId, { body: 'tran', kind: 'text' });
    const outsider = testUserId();
    const removed = testUserId();
    await addTestMember(conversationId, removed);
    await sql`update chat.conversation_members set deleted_at = now()
               where conversation_id = ${conversationId} and user_id = ${removed}`;

    for (const caller of [outsider, removed]) {
      const media = await get(caller, `/conversations/${conversationId}/media`, { kind: 'image' });
      const found = await get(caller, `/conversations/${conversationId}/messages/search`, { q: 'tran' });
      expect(media.status).toBe(403);
      expect(found.status).toBe(403);
    }
  });

  it('answers 400 for a blank or over-long query, and for an unknown kind', async () => {
    const { conversationId, userId } = await groupWithMember();
    const path = `/conversations/${conversationId}/messages/search`;

    expect((await get(userId, path, { q: '   ' })).status).toBe(400);
    expect((await get(userId, path, { q: 'a'.repeat(101) })).status).toBe(400);
    expect((await get(userId, path, {})).status).toBe(400);
    expect((await get(userId, path, { q: ` ${'a'.repeat(100)} ` })).status).toBe(200);
    expect((await get(userId, `/conversations/${conversationId}/media`, { kind: 'text' })).status).toBe(400);
  });

  it('answers 200 with the contract shape, and a retracted attachment is absent', async () => {
    const { conversationId, userId } = await groupWithMember();
    const image = await insertMessage(conversationId, { kind: 'image' });
    await insertMessage(conversationId, { kind: 'image', retracted: true });

    const response = await get(userId, `/conversations/${conversationId}/media`, { kind: 'image' });

    expect(response.status).toBe(200);
    const body = response.body as MediaGalleryPageDto;
    expect(body.nextBeforeSeq).toBeNull();
    expect(body.items.map((m: MessageDto) => m.id)).toEqual([image.id]);
    expect(body.items[0]?.media?.key).toBe(`uploads/${image.id}/file`);
  });
});

/**
 * The plan of the query that actually runs (the store's own builder, not a
 * copy), shown in the test log and checked for each index by name.
 *
 * Not flaky by construction: a test database holds a few hundred rows, where
 * a sequential scan is honestly the cheapest plan and the planner would pick
 * it. `enable_seqscan = off`, local to one rolled-back transaction, takes that
 * option away, so what is proven is the thing that can regress — that the
 * query's expressions still match the indexes' — not a cost estimate.
 */
describe('EXPLAIN (migration 20260929050000)', () => {
  const planOf = async (query: { toSQL(): { sql: string; params: unknown[] } }): Promise<string> => {
    const { sql: text, params } = query.toSQL();
    let plan = '';
    await sql.begin(async (tx) => {
      await tx`set local enable_seqscan = off`;
      const rows = await tx.unsafe(`explain ${text}`, params as never[]);
      plan = rows.map((row) => String(Object.values(row)[0])).join('\n');
    });
    return plan;
  };

  it('the gallery reads messages_conversation_kind_seq_idx', async () => {
    const { conversationId } = await groupWithMember();
    const kind: GalleryKind = { value: 'image' };
    // On chat's own database (D-129) a conversation with no rows is costed the
    // same through either index, and the history one wins the tie. Give it the
    // shape the kind index exists for — many messages, few of this kind — with
    // fresh statistics, and remove them afterwards (as the search test does).
    await sql`
      insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
      select gen_random_uuid(), ${conversationId}, gen_random_uuid(),
             case when g % 100 = 0 then 'image' else 'text' end, 'x ' || g, gen_random_uuid()
        from generate_series(1, 1000) g`;
    let plan: string;
    try {
      await sql`analyze chat.messages`;
      plan = await planOf(mediaPageQuery(db, conversationId, kind, 1_000_000, 0, 31));
    } finally {
      await sql`delete from chat.messages where conversation_id = ${conversationId}`;
    }
    console.info(`gallery plan:\n${plan}`);
    expect(plan).toContain('messages_conversation_kind_seq_idx');
  });

  it('search reads messages_body_search_idx', async () => {
    // Search has an honest competitor even with sequential scans off: the
    // history index narrows to the conversation, and for a small one that
    // *is* cheaper. So give the conversation the shape the GIN index exists
    // for — a thousand messages, one rare word — and fresh statistics. Each
    // row the competitor filters pays for an unaccent call, so it is costed
    // several times the GIN lookup, not a coin toss.
    //
    // The GIN side is estimated as a fixed fraction of the whole table (a
    // prefix match has no statistics), so the rows are removed afterwards:
    // left behind, every local run would add a thousand and, over enough
    // runs on one database, erode the margin.
    const { conversationId } = await groupWithMember();
    const rare = `zq${uuidv7().replace(/-/g, '').slice(-12)}`;
    await sql`
      insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
      select gen_random_uuid(), ${conversationId}, gen_random_uuid(), 'text',
             case when g = 1 then ${`Trần ${rare}`} else 'xin chào ' || g end, gen_random_uuid()
        from generate_series(1, 1000) g`;
    let plan: string;
    try {
      await sql`analyze chat.messages`;
      plan = await planOf(searchPageQuery(db, conversationId, [rare.slice(0, 8)], null, 0, 31));
    } finally {
      await sql`delete from chat.messages where conversation_id = ${conversationId}`;
    }
    console.info(`search plan:\n${plan}`);
    expect(plan).toContain('messages_body_search_idx');
  });
});
