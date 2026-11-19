import { InvokeCommand, type LambdaClient } from '@aws-sdk/client-lambda';
import type { OutboxRelayTrigger } from '@identity/application/ports.js';

export interface RelayTriggerOptions {
  /** At most one invoke per this many ms, per container. Default 1000. */
  readonly minIntervalMs?: number;
  /** How long one invoke request may take before it is abandoned. Default 2000. */
  readonly timeoutMs?: number;
  readonly now?: () => number;
  /** Called at most once per container, with the first failure. Default `console.warn`. */
  readonly warn?: (message: string, cause: unknown) => void;
}

/**
 * D-145, D-164 — `OutboxRelayTrigger` as an asynchronous (`InvocationType: 'Event'`)
 * invoke of the outbox relay function.
 *
 * Takes the client and the function to invoke as arguments, like every outbound
 * adapter here. `functionName` may carry a qualifier (`name:live`), which is how
 * Terraform hands it over: the relay is deployed to its `live` alias.
 *
 * **It never throws and never waits long.** `Event` returns as soon as Lambda
 * has queued the call (tens of milliseconds), and the request is abandoned
 * after `timeoutMs`. It is awaited rather than left running because Lambda
 * freezes the container when the handler returns — an unawaited request can
 * sit frozen mid-flight and never leave. The first failure in a container is
 * logged; later ones are not, so an IAM or throttling problem is one line, not
 * one per request. The row is in the outbox either way, and the relay's
 * schedule publishes it.
 *
 * **Debounce.** A wake within `minIntervalMs` of the last invoke does not send
 * another; the relay is idempotent, but a burst should not be a stampede. A
 * wake skipped that way may have committed after the relay already read, so a
 * trailing invoke is scheduled for the end of the window. It is best-effort (a
 * frozen container runs it when next thawed), which the relay's schedule backs.
 */
export const createOutboxRelayTrigger = (
  client: Pick<LambdaClient, 'send'>,
  functionName: string,
  {
    minIntervalMs = 1000,
    timeoutMs = 2000,
    now = Date.now,
    warn = (message, cause) => console.warn(message, cause),
  }: RelayTriggerOptions = {},
): OutboxRelayTrigger => {
  let lastInvokeAt = Number.NEGATIVE_INFINITY;
  let trailing: ReturnType<typeof setTimeout> | undefined;
  let warned = false;

  const invoke = async (): Promise<void> => {
    lastInvokeAt = now();
    try {
      await client.send(
        new InvokeCommand({ FunctionName: functionName, InvocationType: 'Event', Payload: '{}' }),
        { abortSignal: AbortSignal.timeout(timeoutMs) },
      );
    } catch (cause) {
      if (warned) return;
      warned = true;
      warn(
        `outbox relay wake failed (later failures in this container are not logged): ${functionName}`,
        cause,
      );
    }
  };

  return {
    async wake(): Promise<void> {
      const sinceLast = now() - lastInvokeAt;
      if (sinceLast >= minIntervalMs) {
        if (trailing !== undefined) {
          clearTimeout(trailing);
          trailing = undefined;
        }
        await invoke();
        return;
      }
      if (trailing !== undefined) return;
      trailing = setTimeout(() => {
        trailing = undefined;
        void invoke();
      }, minIntervalMs - sinceLast);
      trailing.unref();
    },
  };
};
