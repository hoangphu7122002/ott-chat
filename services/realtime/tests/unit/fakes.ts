import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  EventStore,
  OnlineConnection,
  PresenceConnections,
  Sleeper,
} from '@realtime/application/ports.js';
import type { Connection } from '@realtime/domain/connection.js';

/** Hand-written in-memory fake — no mocking library, no I/O. */
export class FakeEventStore implements EventStore {
  private readonly claimed = new Set<string>();

  async claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>> {
    const key = `${eventId}:${handler}`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);
    return ok('claimed');
  }

  /** Test helper: how many distinct (eventId, handler) pairs were ever claimed. */
  get size(): number {
    return this.claimed.size;
  }
}

export class FakeConnectionRepository implements ConnectionRepository {
  private readonly connections: Connection[] = [];
  private failing = false;
  readonly forgotten: string[] = [];

  constructor(seed: Connection[] = []) {
    this.connections.push(...seed);
  }

  /** Makes `listForUsers` answer with a failed `Result` from here on. */
  fail(): void {
    this.failing = true;
  }

  /**
   * ⚠️ **This fake cannot model one rule the adapter enforces**, and no
   * version of it can: the real query filters expired rows
   * (`attribute_not_exists(ttl) OR ttl > now`) because DynamoDB's own TTL
   * sweep is best-effort and lags for hours — but `Connection` (domain)
   * carries `userId`, `connectionId` and `connectedAt`, and no expiry. The
   * field the query filters on does not cross the port.
   *
   * So "a stale connection is not handed back" is provable **only** in
   * `tests/integration/connection-repository.test.ts`, never here. Noted
   * rather than silently missing — the #56 audit found three fakes that
   * disagreed with their adapter and were fixed; this is the one that cannot
   * be, and knowing which is which is the point of the audit.
   */
  async listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'connection lookup failed'));
    return ok(this.connections.filter((c) => userIds.includes(c.userId)));
  }

  async forget(connectionId: string): Promise<Result<void, AppError>> {
    this.forgotten.push(connectionId);
    const index = this.connections.findIndex((c) => c.connectionId === connectionId);
    if (index !== -1) this.connections.splice(index, 1);
    return ok(undefined);
  }
}

/**
 * FR-3.10, D-181: the presence reads over a seeded list of connections, each with a heartbeat.
 * Like the adapter, both answers apply the `since` bound — a dead connection (old heartbeat) is
 * not online. `scans` counts the whole-table reads, which the cache test asserts on.
 */
export class FakePresenceConnections implements PresenceConnections {
  private readonly rows: { userId: string; connectionId: string; lastHeartbeat: Date }[] = [];
  scans = 0;

  seed(userId: string, connectionId: string, lastHeartbeat: Date): this {
    this.rows.push({ userId, connectionId, lastHeartbeat });
    return this;
  }

  /** Test seam: the person's connections close between the event and the check. */
  dropAllFor(userId: string): void {
    for (let i = this.rows.length - 1; i >= 0; i -= 1) {
      if (this.rows[i]?.userId === userId) this.rows.splice(i, 1);
    }
  }

  async listOnline(since: Date): Promise<Result<OnlineConnection[], AppError>> {
    this.scans += 1;
    return ok(
      this.rows
        .filter((row) => row.lastHeartbeat.getTime() >= since.getTime())
        .map(({ userId, connectionId }) => ({ userId, connectionId })),
    );
  }

  async hasLiveConnection(userId: string, since: Date): Promise<Result<boolean, AppError>> {
    return ok(
      this.rows.some((row) => row.userId === userId && row.lastHeartbeat.getTime() >= since.getTime()),
    );
  }
}

/** A `Sleeper` that records how long it was asked to wait and returns at once, running `onSleep` first. */
export class RecordingSleeper implements Sleeper {
  readonly slept: number[] = [];
  onSleep: () => void = () => undefined;

  async sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    this.onSleep();
  }
}

/** Posts to `failing`/`throwing` connection ids fail (as a `Result` or as a throw); everyone else succeeds. */
export class FakeConnectionPoster implements ConnectionPoster {
  readonly posted: { connectionId: string; frame: SocketFrame }[] = [];

  constructor(
    private readonly failing: ReadonlySet<string> = new Set(),
    private readonly throwing: ReadonlySet<string> = new Set(),
  ) {}

  async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
    if (this.throwing.has(connectionId)) throw new Error('poster threw');
    this.posted.push({ connectionId, frame });
    if (this.failing.has(connectionId)) return err(appError(ErrorCode.Internal, 'stale connection'));
    return ok(undefined);
  }
}
