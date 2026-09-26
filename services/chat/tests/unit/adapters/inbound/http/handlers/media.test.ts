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
  return {
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken,
    ...overrides,
  };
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

async function seedMembership(deps: ChatDeps): Promise<void> {
  await deps.memberships.add('conv-1', 'user-1', { value: 'member' }, 1, clock.now());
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
      requestWith({ headers: {}, params: { id: 'conv-1', key: 'uploads/user-1/x' } }),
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
        params: { id: 'conv-1', key: 'uploads/user-1/x' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 404, not a 500 or a crash, when deps.media is absent', async () => {
    const deps = makeDeps();
    await seedMembership(deps);
    const response = await getMediaViewUrl(
      deps,
      requestWith({ params: { id: 'conv-1', key: 'uploads/user-1/x' } }),
    );
    expect(response.status).toBe(404);
  });

  it('returns 200 with the signed url and its expiry for a member', async () => {
    const deps = makeDeps({ media: fakeMediaSigner() });
    await seedMembership(deps);
    const response = await getMediaViewUrl(
      deps,
      requestWith({ params: { id: 'conv-1', key: 'uploads/user-1/x' } }),
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      url: 'https://cdn.example/uploads/user-1/x?Signature=abc',
      expiresAt: new Date(clock.now().getTime() + 2 * 60 * 60 * 1000).toISOString(),
    });
  });
});
