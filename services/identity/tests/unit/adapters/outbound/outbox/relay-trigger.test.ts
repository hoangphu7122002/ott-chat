import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvokeCommand } from '@aws-sdk/client-lambda';
import { createOutboxRelayTrigger } from '@identity/adapters/outbound/outbox/relay-trigger.js';

/** D-165 — the adapter: an async invoke, debounced, and silent about failure. */
const FUNCTION = 'ott-identity-outbox-dev:live';

type Send = (command: unknown, options?: unknown) => Promise<unknown>;
const fakeClient = (send = vi.fn<Send>(async () => ({}))) => ({ send });

describe('createOutboxRelayTrigger', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('invokes the function asynchronously (InvocationType Event)', async () => {
    const client = fakeClient();
    await createOutboxRelayTrigger(client as never, FUNCTION).wake();

    expect(client.send).toHaveBeenCalledTimes(1);
    const command = client.send.mock.calls[0]?.[0] as InvokeCommand;
    expect(command).toBeInstanceOf(InvokeCommand);
    expect(command.input).toMatchObject({ FunctionName: FUNCTION, InvocationType: 'Event' });
  });

  it('a burst inside the window sends one invoke now and one trailing invoke at the window end', async () => {
    const client = fakeClient();
    const relay = createOutboxRelayTrigger(client as never, FUNCTION, { minIntervalMs: 1000 });

    await relay.wake();
    await relay.wake();
    await relay.wake();
    expect(client.send).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(client.send).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(5000);
    expect(client.send).toHaveBeenCalledTimes(2);
  });

  it('invokes again for a wake after the window', async () => {
    const client = fakeClient();
    const relay = createOutboxRelayTrigger(client as never, FUNCTION, { minIntervalMs: 1000 });

    await relay.wake();
    await vi.advanceTimersByTimeAsync(1500);
    await relay.wake();

    expect(client.send).toHaveBeenCalledTimes(2);
  });

  it('never throws, and logs only the first failure in a container', async () => {
    const client = fakeClient(vi.fn<Send>(async () => Promise.reject(new Error('AccessDenied'))));
    const warn = vi.fn();
    const relay = createOutboxRelayTrigger(client as never, FUNCTION, { minIntervalMs: 0, warn });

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
