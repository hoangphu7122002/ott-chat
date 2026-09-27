import { appError, ErrorCode, err, fixedClock, ok, type AppError, type Result } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import type { VerifyAccessToken } from '@ott/platform/http';
import type { ConnectionRepository } from '@chat/application/ports.js';
import { connect, defaultRoute, disconnect } from '@chat/adapters/inbound/ws/handlers.js';
import type { ChatWsDeps } from '@chat/adapters/inbound/ws/types.js';

/**
 * Hand-written in-memory fake, kept in this file rather than the shared
 * `tests/unit/fakes.ts` — that file is outside this ticket's file scope
 * (`tests/unit/adapters/inbound/ws/**` only).
 */
class FakeConnectionRepository implements ConnectionRepository {
  readonly registered: { userId: string; connectionId: string; at: Date }[] = [];
  readonly forgotten: string[] = [];
  readonly heartbeats: { connectionId: string; at: Date }[] = [];

  /** Set by a test that wants to model the store itself failing. */
  registerResult: Result<void, AppError> = ok(undefined);

  async register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>> {
    if (!this.registerResult.ok) return this.registerResult;
    this.registered.push({ userId, connectionId, at: now });
    return ok(undefined);
  }

  async forget(connectionId: string): Promise<Result<void, AppError>> {
    this.forgotten.push(connectionId);
    return ok(undefined);
  }

  async recordHeartbeat(connectionId: string, now: Date): Promise<Result<void, AppError>> {
    this.heartbeats.push({ connectionId, at: now });
    return ok(undefined);
  }

  async lastHeartbeatFor(): Promise<Result<Date | null, AppError>> {
    return ok(null); // unused here — covered by read-presence.test.ts and record-heartbeat.test.ts
  }
}

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const verifyAsAlice: VerifyAccessToken = async () => ok({ userId: 'user-1', email: 'alice@example.com' });

function makeDeps(verifyAccessToken: VerifyAccessToken = verifyAsAlice): {
  deps: ChatWsDeps;
  connections: FakeConnectionRepository;
} {
  const connections = new FakeConnectionRepository();
  return { deps: { connections, clock, verifyAccessToken }, connections };
}

describe('connect', () => {
  it('registers the connection and answers 200 for a valid token', async () => {
    const { deps, connections } = makeDeps();

    const response = await connect(deps, 'conn-1', 'a-valid-token');

    expect(response.status).toBe(200);
    expect(connections.registered).toEqual([{ userId: 'user-1', connectionId: 'conn-1', at: clock.now() }]);
  });

  it('answers 401 and registers nothing when no token was sent', async () => {
    const { deps, connections } = makeDeps();

    const response = await connect(deps, 'conn-1', undefined);

    expect(response.status).toBe(401);
    expect(connections.registered).toEqual([]);
  });

  it('answers 401 and registers nothing for an expired or wrong-signature token', async () => {
    const rejectVerify: VerifyAccessToken = async () =>
      err(appError(ErrorCode.Unauthorised, 'token verification failed'));
    const { deps, connections } = makeDeps(rejectVerify);

    const response = await connect(deps, 'conn-1', 'a-bad-token');

    expect(response.status).toBe(401);
    expect(connections.registered).toEqual([]);
  });

  it("answers with the store's own error status when register itself fails, not a blanket 401", async () => {
    const { deps, connections } = makeDeps();
    connections.registerResult = err(appError(ErrorCode.Internal, 'table unavailable'));

    const response = await connect(deps, 'conn-1', 'a-valid-token');

    expect(response.status).toBe(500);
    expect(connections.registered).toEqual([]);
  });
});

describe('disconnect', () => {
  it('forgets the connection and answers 200', async () => {
    const { deps, connections } = makeDeps();

    const response = await disconnect(deps, 'conn-1');

    expect(response.status).toBe(200);
    expect(connections.forgotten).toEqual(['conn-1']);
  });

  it('succeeds even for a connection that is already gone (best-effort, idempotent forget)', async () => {
    const { deps } = makeDeps();

    const response = await disconnect(deps, 'unknown-conn');

    expect(response.status).toBe(200);
  });
});

describe('defaultRoute', () => {
  it('records a heartbeat for the connection and answers 200 (FR-3.4, D-10)', async () => {
    const { deps, connections } = makeDeps();

    const response = await defaultRoute(deps, 'conn-1');

    expect(response.status).toBe(200);
    expect(connections.heartbeats).toEqual([{ connectionId: 'conn-1', at: clock.now() }]);
  });

  it('answers 200 even for a connection that already closed — best-effort, like disconnect', async () => {
    const { deps } = makeDeps();

    const response = await defaultRoute(deps, 'unknown-conn');

    expect(response.status).toBe(200);
  });
});
