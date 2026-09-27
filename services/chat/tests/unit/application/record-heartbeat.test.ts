import { describe, expect, it } from 'vitest';
import { fixedClock, isOk } from '@ott/kernel';
import { recordHeartbeat } from '@chat/application/record-heartbeat.js';
import { FakeConnectionRepository } from '@chat/tests/unit/fakes.js';

const CONNECTED_AT = new Date('2026-01-01T00:00:00Z');
const HEARTBEAT_AT = new Date('2026-01-01T00:01:00Z');

describe('recordHeartbeat', () => {
  it('moves lastHeartbeat forward for a registered connection', async () => {
    const connections = new FakeConnectionRepository();
    await connections.register('user-1', 'conn-1', CONNECTED_AT);

    const result = await recordHeartbeat(
      { connections, clock: fixedClock(HEARTBEAT_AT) },
      { connectionId: 'conn-1' },
    );

    expect(isOk(result)).toBe(true);
    const last = await connections.lastHeartbeatFor('user-1');
    expect(last.ok && last.value).toEqual(HEARTBEAT_AT);
  });

  it('is idempotent: a connection that already closed still answers ok', async () => {
    const connections = new FakeConnectionRepository();

    const result = await recordHeartbeat(
      { connections, clock: fixedClock(HEARTBEAT_AT) },
      { connectionId: 'never-registered' },
    );

    expect(isOk(result)).toBe(true);
  });
});
