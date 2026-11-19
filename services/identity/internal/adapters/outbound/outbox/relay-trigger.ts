import { InvokeCommand, type LambdaClient } from '@aws-sdk/client-lambda';
import type { OutboxRelayTrigger } from '@identity/application/ports.js';

export interface RelayTriggerOptions {
  /** How long one invoke request may take before it is abandoned. Default 2000. */
  readonly timeoutMs?: number;
  /** Called at most once per container, with the first failure. Default `console.warn`. */
  readonly warn?: (message: string, cause: unknown) => void;
}

/**
 * D-145, D-165 — `OutboxRelayTrigger` as an asynchronous (`InvocationType: 'Event'`)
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
 * **No debounce, on purpose** (chat's adapter has one; this one must not).
 * A debounce has to schedule a trailing invoke for the wake it skipped, and a
 * timer does not survive Lambda freezing the container between requests: it
 * fires at the *next* request's thaw — before that request has written —
 * and that request's own wake is then skipped as "too soon". Measured on dev
 * (D-165): the relay started 70 ms after the handler did, found nothing, and the
 * block waited for the schedule. identity writes are rare and the relay is
 * idempotent and splits a backlog (`for update skip locked`), so one invoke per
 * mutating request costs nothing worth saving.
 */
export const createOutboxRelayTrigger = (
  client: Pick<LambdaClient, 'send'>,
  functionName: string,
  { timeoutMs = 2000, warn = (message, cause) => console.warn(message, cause) }: RelayTriggerOptions = {},
): OutboxRelayTrigger => {
  let warned = false;

  return {
    async wake(): Promise<void> {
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
    },
  };
};
