import { appError, err, ErrorCode, ok, type AppError, type Clock, type Result } from '@ott/kernel';
import type { BlockChecker, ConnectionRepository } from './ports.js';

/** FR-3.4: correct within 2 minutes, not real-time — the accuracy D-10 traded push away for. */
const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export interface ReadPresenceInput {
  readonly userId: string;
  /** Who is asking — BUG-012: a block in either direction makes the answer `online: false`. */
  readonly callerId: string;
}

export interface Presence {
  readonly userId: string;
  readonly online: boolean;
}

/**
 * Release #7, T5 — presence by pull (D-10, FR-3.4). "Online" is derived here,
 * not stored: the port hands back a fact (the newest heartbeat, or none), and
 * this is the one place that turns it into a verdict against the clock, so
 * the 2-minute window is written once rather than copied into every caller.
 */
export const readPresence = async (
  ports: {
    connections: ConnectionRepository;
    clock: Clock;
    /** BUG-012, D-120. Absent fails closed: presence is not answered without the check. */
    blocks?: BlockChecker | undefined;
  },
  input: ReadPresenceInput,
): Promise<Result<Presence, AppError>> => {
  // Asking about yourself is never a leak; anyone else is checked first, so a
  // blocked pair reads "offline" without a heartbeat being touched.
  if (input.userId !== input.callerId) {
    if (ports.blocks === undefined) {
      return err(appError(ErrorCode.Internal, 'block check is not configured in this environment'));
    }
    const blocked = await ports.blocks.blockedBetween(input.callerId, input.userId);
    if (!blocked.ok) return blocked;
    if (blocked.value) return ok({ userId: input.userId, online: false });
  }

  const lastHeartbeat = await ports.connections.lastHeartbeatFor(input.userId);
  if (!lastHeartbeat.ok) return lastHeartbeat;

  const online =
    lastHeartbeat.value !== null &&
    ports.clock.now().getTime() - lastHeartbeat.value.getTime() <= ONLINE_WINDOW_MS;

  return ok({ userId: input.userId, online });
};
