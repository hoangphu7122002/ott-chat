import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock, ok } from '@ott/kernel';
import type { VerifyAccessToken } from '@ott/platform/http';
import { connect, disconnect } from '@chat/adapters/inbound/ws/handlers.js';
import type { ChatWsDeps } from '@chat/adapters/inbound/ws/types.js';
import type { EventPublisher } from '@chat/application/ports.js';
import { FakeConnectionRepository, RecordingEventPublisher } from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));
const verifyAsAlice: VerifyAccessToken = async () => ok({ userId: 'user-1', email: 'alice@example.com' });

function setup(events: EventPublisher = new RecordingEventPublisher()) {
  const connections = new FakeConnectionRepository();
  const deps: ChatWsDeps = { connections, clock, verifyAccessToken: verifyAsAlice, events };
  return { deps, connections, events };
}

const online = (events: RecordingEventPublisher): boolean[] =>
  events.published.flatMap((e) => (e.type === 'PresenceChanged' ? [e.online] : []));

afterEach(() => {
  vi.useRealTimers();
});

// FR-3.10, D-181 — the socket's own lifecycle is what announces presence.
describe('$connect / $disconnect announce presence', () => {
  it('announces online on the first connection and offline on the last disconnect — a second device changes nothing', async () => {
    const { deps, events } = setup();
    const recorder = events as RecordingEventPublisher;

    await connect(deps, 'phone', 'token'); // first -> online
    await connect(deps, 'laptop', 'token'); // second device -> nothing
    await disconnect(deps, 'phone'); // laptop still there -> nothing
    await disconnect(deps, 'laptop'); // last -> offline

    expect(online(recorder)).toEqual([true, false]);
  });

  it('a duplicate $disconnect for a connection already gone announces nothing', async () => {
    const { deps, events } = setup();
    const recorder = events as RecordingEventPublisher;
    await connect(deps, 'phone', 'token');
    await disconnect(deps, 'phone');
    await disconnect(deps, 'phone'); // API Gateway may deliver it twice

    expect(online(recorder)).toEqual([true, false]);
  });

  it('a refused token registers and announces nothing', async () => {
    const { deps, events } = setup();

    await connect(deps, 'phone', undefined);

    expect((events as RecordingEventPublisher).published).toEqual([]);
  });

  it('works unchanged without a bus: the same answers, and no owner lookup on disconnect', async () => {
    const connections = new FakeConnectionRepository();
    const deps: ChatWsDeps = { connections, clock, verifyAccessToken: verifyAsAlice };

    expect((await connect(deps, 'phone', 'token')).status).toBe(200);
    expect((await disconnect(deps, 'phone')).status).toBe(200);
    expect(connections.forgotten).toEqual(['phone']);
  });

  it('a bus that never answers cannot hold the socket: $connect still answers 200 after the 2.5 s deadline', async () => {
    vi.useFakeTimers();
    const hanging: EventPublisher = { publish: () => new Promise(() => undefined) };
    const { deps, connections } = setup(hanging);

    const pending = connect(deps, 'phone', 'token');
    await vi.advanceTimersByTimeAsync(2600);
    const response = await pending;

    expect(response.status).toBe(200);
    expect(connections.registered).toHaveLength(1);
  });
});
