import type { AppError, Clock, Result } from '@ott/kernel';
import type { ConnectionRepository } from './ports.js';

export interface RecordHeartbeatInput {
  readonly connectionId: string;
}

/**
 * Release #7, T5 — presence by pull (D-10, FR-3.4). Called from the socket's
 * `$default` route every time the client's 60-second heartbeat arrives; the
 * frame's own content is never inspected; arriving at all is the signal.
 *
 * A thin wrapper around the port rather than the port called directly from
 * the adapter (unlike `connect`/`disconnect`, which predate this ticket) so
 * this stays consistent with every other use case: an adapter translates and
 * calls application, application never lives in an adapter.
 */
export const recordHeartbeat = async (
  ports: { connections: ConnectionRepository; clock: Clock },
  input: RecordHeartbeatInput,
): Promise<Result<void, AppError>> =>
  ports.connections.recordHeartbeat(input.connectionId, ports.clock.now());
