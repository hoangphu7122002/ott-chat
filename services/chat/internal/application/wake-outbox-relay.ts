import type { OutboxRelayTrigger } from './ports.js';

/**
 * D-144 — wake the outbox relay after a committed change, if this environment
 * has one to wake. Never throws, whatever the trigger does (see
 * `OutboxRelayTrigger`): the change is already committed, and its event is in
 * the outbox for the hourly poll if the wake is lost.
 */
export const wakeOutboxRelay = async (relay: OutboxRelayTrigger | undefined): Promise<void> => {
  if (relay === undefined) return;
  try {
    await relay.wake();
  } catch {
    // Deliberately silent: the adapter logs its own failure once; a use case has no business with it.
  }
};
