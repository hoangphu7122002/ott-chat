import { appError, ErrorCode, err, ok } from '@ott/kernel';
import { describe, expect, it, vi } from 'vitest';
import { authenticateAdmin } from '@ott/platform/http';
import type { HttpRequest, IsAdmin, VerifyAccessToken } from '@ott/platform/http';

const request = (headers: Record<string, string | undefined>): HttpRequest => ({
  headers,
  params: {},
  query: {},
  body: undefined,
});

const caller = { userId: 'u1', email: 'u1@example.com' };
const verify: VerifyAccessToken = async () => ok(caller);
const bearer = { authorization: 'Bearer t' };

describe('authenticateAdmin (D-125)', () => {
  it('401 with no token, and never asks isAdmin', async () => {
    const isAdmin = vi.fn<IsAdmin>();
    const result = await authenticateAdmin(request({}), verify, isAdmin);
    expect(!result.ok && result.error.code).toBe(ErrorCode.Unauthorised);
    expect(isAdmin).not.toHaveBeenCalled();
  });

  it('403 for a valid caller who is not an admin', async () => {
    const result = await authenticateAdmin(request(bearer), verify, async () => ok(false));
    expect(!result.ok && result.error.code).toBe(ErrorCode.Forbidden);
  });

  it('returns the caller for an admin, asking about that user id', async () => {
    const isAdmin = vi.fn<IsAdmin>(async () => ok(true));
    const result = await authenticateAdmin(request(bearer), verify, isAdmin);
    expect(result).toEqual(ok(caller));
    expect(isAdmin).toHaveBeenCalledWith('u1');
  });

  it('passes an isAdmin error through', async () => {
    const failure = appError(ErrorCode.Internal, 'db down');
    const result = await authenticateAdmin(request(bearer), verify, async () => err(failure));
    expect(result).toEqual(err(failure));
  });
});
