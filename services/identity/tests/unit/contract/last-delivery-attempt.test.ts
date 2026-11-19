import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';

/**
 * The account-deletion consumers report `failed` on LAST_DELIVERY_ATTEMPT, which
 * must be the delivery SQS makes before it moves the message to the DLQ
 * (`max_receive_count` in terraform/modules/event-bus). Report earlier and a step
 * shows as failed while it still has retries; report later and it never does,
 * because the message is already in the DLQ.
 */
const VARIABLES = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'terraform',
  'modules',
  'event-bus',
  'variables.tf',
);

function maxReceiveCountDefault(): number {
  const block = /variable "max_receive_count" \{[\s\S]*?\n\}/.exec(readFileSync(VARIABLES, 'utf8'));
  const value = block ? /^\s*default\s*=\s*(\d+)/m.exec(block[0]) : null;
  if (!value) throw new Error(`no max_receive_count default in ${VARIABLES}`);
  return Number(value[1]);
}

describe('LAST_DELIVERY_ATTEMPT', () => {
  it('equals the event bus max_receive_count', () => {
    expect(LAST_DELIVERY_ATTEMPT).toBe(maxReceiveCountDefault());
  });
});
