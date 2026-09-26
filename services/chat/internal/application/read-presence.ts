import { ok, type AppError, type Clock, type Result } from '@ott/kernel';
import type { ConnectionRepository } from './ports.js';

/** FR-3.4: correct within 2 minutes, not real-time — the accuracy D-10 traded push away for. */
const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export interface ReadPresenceInput {
  readonly userId: string;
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
  ports: { connections: ConnectionRepository; clock: Clock },
  input: ReadPresenceInput,
): Promise<Result<Presence, AppError>> => {
  const lastHeartbeat = await ports.connections.lastHeartbeatFor(input.userId);
  if (!lastHeartbeat.ok) return lastHeartbeat;

  const online =
    lastHeartbeat.value !== null &&
    ports.clock.now().getTime() - lastHeartbeat.value.getTime() <= ONLINE_WINDOW_MS;

  return ok({ userId: input.userId, online });
};
