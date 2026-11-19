import { describe, expect, it, vi } from 'vitest';
import { InvokeCommand } from '@aws-sdk/client-lambda';
import { createOutboxRelayTrigger } from '@identity/adapters/outbound/outbox/relay-trigger.js';

/** D-165 — the adapter: an async invoke per wake, and silent about failure. */
const FUNCTION = 'ott-identity-outbox-dev:live';

type Send = (command: unknown, options?: unknown) => Promise<unknown>;
const fakeClient = (send = vi.fn<Send>(async () => ({}))) => ({ send });

describe('createOutboxRelayTrigger', () => {
  it('invokes the function asynchronously (InvocationType Event)', async () => {
    const client = fakeClient();
    await createOutboxRelayTrigger(client as never, FUNCTION).wake();

    expect(client.send).toHaveBeenCalledTimes(1);
    const command = client.send.mock.calls[0]?.[0] as InvokeCommand;
    expect(command).toBeInstanceOf(InvokeCommand);
    expect(command.input).toMatchObject({ FunctionName: FUNCTION, InvocationType: 'Event' });
  });

  it('invokes on every wake, with nothing deferred to a timer a frozen container would lose', async () => {
    vi.useFakeTimers();
    try {
      const client = fakeClient();
      const relay = createOutboxRelayTrigger(client as never, FUNCTION);

      await relay.wake();
      await relay.wake();
      await relay.wake();

      expect(client.send).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never throws, and logs only the first failure in a container', async () => {
    const client = fakeClient(vi.fn<Send>(async () => Promise.reject(new Error('AccessDenied'))));
    const warn = vi.fn();
    const relay = createOutboxRelayTrigger(client as never, FUNCTION, { warn });

    await expect(relay.wake()).resolves.toBeUndefined();
    await expect(relay.wake()).resolves.toBeUndefined();
    await expect(relay.wake()).resolves.toBeUndefined();

    expect(client.send).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gives each request a timeout so a hung call cannot hold the response', async () => {
    const client = fakeClient();
    await createOutboxRelayTrigger(client as never, FUNCTION).wake();

    const options = client.send.mock.calls[0]?.[1] as { abortSignal: AbortSignal };
    expect(options.abortSignal).toBeInstanceOf(AbortSignal);
  });
});
