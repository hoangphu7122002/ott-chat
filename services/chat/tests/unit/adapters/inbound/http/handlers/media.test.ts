import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getMediaViewUrl, postMediaUploadUrl } from '@chat/adapters/inbound/http/handlers/media.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { MediaUrlSigner } from '@chat/application/ports.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

/** Alice (`user-1`) is a member of `conv-1`; Bob (`user-2`) is not. */
const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: 'user-1', email: 'alice@example.com' });
  if (token === 'bob-token') return ok({ userId: 'user-2', email: 'bob@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

/** Hand-written in-memory fake — no mocking library, no I/O (same rule as `fakes.ts`). */
function fakeMediaSigner(overrides: Partial<MediaUrlSigner> = {}): MediaUrlSigner {
  return {
    uploadUrl: async () =>
      ok({ url: 'https://s3.example/upload', fields: { key: 'x' }, key: 'uploads/user-1/x' }),
    viewUrl: async () => ok('https://cdn.example/uploads/user-1/x?Signature=abc'),
    verify: async () => ok({ contentType: 'image/png', sizeBytes: 1 }),
    ...overrides,
  };
}

function makeDeps(overrides: Partial<ChatDeps> = {}): ChatDeps {
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken,
    ...overrides,
  });
}

function requestWith(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    headers: { authorization: 'Bearer alice-token' },
    params: { id: 'conv-1' },
    query: {},
    body: undefined,
    ...overrides,
  };
}

/**
 * `joinedAtSeq: 0` — a member from before anything was said, which is what most
 * of these tests mean by "a member". It is not a neutral default: the media
 * check applies FR-2.3's cut-off, so seeding a later seq here makes every
 * attachment in these fixtures invisible, exactly as it should.
 */
async function seedMembership(deps: ChatDeps): Promise<void> {
  await deps.memberships.add('conv-1', 'user-1', { value: 'member' }, 0, clock.now());
}

/**
 * Sends a live image message carrying `key` in `conversationId`, so
 * `mediaBelongsToConversation` finds it. Takes the concrete
 * `FakeMessageRepository`, not `ChatDeps['messages']` (`MessageRepository`,
 * frozen this ticket): the attachment parameter is additive, the same reason
 * `send-message.ts` has its own `MessageRepositoryWithMedia`.
 */
async function seedMediaMessage(
  messages: FakeMessageRepository,
  conversationId: string,
  key: string,
): Promise<void> {
  await messages.send(
    conversationId,
    'user-1',
    { value: 'image' },
    '',
    `client-${conversationId}-${key}`,
    clock.now(),
    { key, contentType: 'image/png', sizeBytes: 1 },
  );
}

describe('postMediaUploadUrl', () => {
  it('returns 401 with no token', async () => {
    const response = await postMediaUploadUrl(makeDeps(), requestWith({ headers: {} }));
    expect(response.status).toBe(401);
  });

  it('returns 403 for a caller who is not a member of the conversation', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await postMediaUploadUrl(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        body: { contentType: 'image/png', sizeBytes: 1 },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 404, not a 500 or a crash, when deps.media is absent', async () => {
    const deps = makeDeps();
    await seedMembership(deps);
    const response = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'image/png', sizeBytes: 1 } }),
    );
    expect(response.status).toBe(404);
  });

  it('returns 400 for an unsupported content type', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'application/msword', sizeBytes: 1 } }),
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when the declared size exceeds the kind’s limit', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'image/png', sizeBytes: 100 * 1024 * 1024 } }),
    );
    expect(response.status).toBe(400);
  });

  it('FR-5.14: presigns an audio upload for each allowed audio type, never a codecs-suffixed one', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    for (const contentType of ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg']) {
      const response = await postMediaUploadUrl(
        deps,
        requestWith({ body: { contentType, sizeBytes: 60_000, durationMs: 30_000 } }),
      );
      expect(response.status).toBe(201);
    }
    const withCodecs = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'audio/webm;codecs=opus', sizeBytes: 60_000 } }),
    );
    expect(withCodecs.status).toBe(400);
  });

  it('FR-5.14: refuses audio over 10 MB and a declared duration over 300000 ms before signing', async () => {
    let signed = 0;
    const deps = makeDeps({
      media: fakeMediaSigner({
        uploadUrl: async () => {
          signed += 1;
          return ok({ url: 'u', fields: {}, key: 'uploads/user-1/x' });
        },
      }),
    });
    await seedMembership(deps);
    const tooBig = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'audio/webm', sizeBytes: 10 * 1024 * 1024 + 1 } }),
    );
    const tooLong = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'audio/webm', sizeBytes: 1000, durationMs: 300_001 } }),
    );
    const atCap = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'audio/webm', sizeBytes: 1000, durationMs: 300_000 } }),
    );
    expect([tooBig.status, tooLong.status, atCap.status]).toEqual([400, 400, 201]);
    expect(signed).toBe(1);
  });

  it('returns 201 with the presigned post on success', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await postMediaUploadUrl(
      deps,
      requestWith({ body: { contentType: 'image/png', sizeBytes: 1024 } }),
    );
    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      url: 'https://s3.example/upload',
      fields: { key: 'x' },
      key: 'uploads/user-1/x',
    });
  });
});

describe('getMediaViewUrl', () => {
  it('returns 401 with no token', async () => {
    const response = await getMediaViewUrl(
      makeDeps(),
      requestWith({ headers: {}, query: { key: 'uploads/user-1/x' } }),
    );
    expect(response.status).toBe(401);
  });

  it('refuses a viewing URL to a non-member', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await getMediaViewUrl(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        query: { key: 'uploads/user-1/x' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 404, not a 500 or a crash, when deps.media is absent', async () => {
    const deps = makeDeps();
    await seedMembership(deps);
    const response = await getMediaViewUrl(deps, requestWith({ query: { key: 'uploads/user-1/x' } }));
    expect(response.status).toBe(404);
  });

  it('returns 400 when the key query parameter is missing', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await getMediaViewUrl(deps, requestWith());
    expect(response.status).toBe(400);
  });

  it('returns 400 when the key query parameter is empty', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await getMediaViewUrl(deps, requestWith({ query: { key: '' } }));
    expect(response.status).toBe(400);
  });

  it('returns 200 with the signed url and its expiry for a member of the conversation the key was sent in', async () => {
    const messages = new FakeMessageRepository();
    const deps = makeDeps({ media: fakeMediaSigner(), messages });
    await seedMembership(deps);
    await seedMediaMessage(messages, 'conv-1', 'uploads/user-1/x');
    const response = await getMediaViewUrl(deps, requestWith({ query: { key: 'uploads/user-1/x' } }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      url: 'https://cdn.example/uploads/user-1/x?Signature=abc',
      expiresAt: new Date(clock.now().getTime() + 2 * 60 * 60 * 1000).toISOString(),
    });
  });

  /**
   * FR-2.3 at the media path. `historyBefore` already refuses to return a
   * message sent before the caller joined; this proves the attachment on such a
   * message is refused too. Found against the deployed stack: a user added to a
   * group read zero messages from its history and could still fetch, byte for
   * byte, an image posted before they arrived.
   */
  it('refuses a viewing URL for a message sent before the caller joined, and never signs it', async () => {
    const messages = new FakeMessageRepository();
    await seedMediaMessage(messages, 'conv-1', 'uploads/user-1/x'); // seq 1
    let viewUrlCalls = 0;
    const deps = makeDeps({
      media: fakeMediaSigner({
        viewUrl: async (key) => {
          viewUrlCalls += 1;
          return ok(`https://cdn.example/${key}`);
        },
      }),
      messages,
    });
    // joined at the message's own seq: historyBefore is strictly greater, so it
    // is not theirs to read, and the attachment is not theirs to view.
    await deps.memberships.add('conv-1', 'user-1', { value: 'member' }, 1, clock.now());

    const response = await getMediaViewUrl(deps, requestWith({ query: { key: 'uploads/user-1/x' } }));

    expect(response.status).toBe(403);
    expect(viewUrlCalls).toBe(0);
  });

  /**
   * R6 T6 — the defect this ticket closes. Bob (`user-2`) is a member of
   * `conv-2`; Alice's photo was sent in `conv-1`, and Bob learned its key by
   * reading `conv-1`'s history before being removed (or, as simplified here,
   * by any means at all — the point is he now knows a key he has no route
   * from). Membership on `conv-2` must not be enough to sign it.
   */
  it('refuses a viewing URL when the key belongs to a message in a different conversation, and never signs it', async () => {
    const messages = new FakeMessageRepository();
    await seedMediaMessage(messages, 'conv-1', 'uploads/user-1/x'); // sent in conv-1
    let viewUrlCalls = 0;
    const deps = makeDeps({
      media: fakeMediaSigner({
        viewUrl: async (key) => {
          viewUrlCalls += 1;
          return ok(`https://cdn.example/${key}?Signature=abc`);
        },
      }),
      messages,
    });
    await deps.memberships.add('conv-2', 'user-2', { value: 'member' }, 1, clock.now()); // Bob, member of conv-2 only

    const response = await getMediaViewUrl(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-2' },
        query: { key: 'uploads/user-1/x' },
      }),
    );

    expect(response.status).toBe(403);
    expect(viewUrlCalls).toBe(0); // not called and its result discarded — never called at all
  });

  it('answers the same forbidden response for a key that exists but belongs to another conversation as for a key that does not exist at all', async () => {
    const messages = new FakeMessageRepository();
    await seedMediaMessage(messages, 'conv-other', 'uploads/user-1/other'); // a real key, but sent in a different conversation
    const deps = makeDeps({ media: fakeMediaSigner(), messages });
    await seedMembership(deps); // Alice is a member of conv-1

    const wrongConversation = await getMediaViewUrl(
      deps,
      requestWith({ query: { key: 'uploads/user-1/other' } }),
    );
    const unknownKey = await getMediaViewUrl(
      deps,
      requestWith({ query: { key: 'uploads/user-1/never-existed' } }),
    );

    expect(wrongConversation.status).toBe(403);
    expect(unknownKey.status).toBe(403);
    expect(wrongConversation.body).toEqual(unknownKey.body);
  });
});
