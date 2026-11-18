import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';

/**
 * The numbers live twice — compiled into the function as defaults (`make dev`,
 * tests) and in `terraform/config/limits` (what the deployed function receives as
 * `RATE_LIMITS`). Two copies are how a "config value" quietly stops being the
 * value in force, so this fails when they part.
 */
const terraform = readFileSync(
  new URL('../../../../../terraform/config/limits/locals.tf', import.meta.url),
  'utf8',
);

const fromTerraform = (name: string): { limit: number; windowSec: number } | undefined => {
  const match = new RegExp(
    `"${name.replace('.', '\\.')}"\\s*=\\s*\\{\\s*limit\\s*=\\s*(\\d+),\\s*windowSec\\s*=\\s*(\\d+)`,
  ).exec(terraform);
  return match === null ? undefined : { limit: Number(match[1]), windowSec: Number(match[2]) };
};

describe('chat rate rules vs terraform/config/limits', () => {
  it.each(Object.entries(CHAT_RATE_DEFAULTS))('%s is the same number in both places', (name, rule) => {
    expect(fromTerraform(name)).toEqual(rule);
  });

  it('every limit is a positive whole number, so a rule can never be silently off', () => {
    for (const rule of Object.values(CHAT_RATE_DEFAULTS)) {
      expect(Number.isInteger(rule.limit) && rule.limit > 0).toBe(true);
      expect(Number.isInteger(rule.windowSec) && rule.windowSec > 0).toBe(true);
    }
  });
});
