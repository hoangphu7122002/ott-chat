import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { IDENTITY_RATE_DEFAULTS } from '@identity/application/rate-rules.js';

/** Same guard as chat's: the compiled defaults and `terraform/config/limits` must agree. */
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

describe('identity rate rules vs terraform/config/limits', () => {
  it.each(Object.entries(IDENTITY_RATE_DEFAULTS))('%s is the same number in both places', (name, rule) => {
    expect(fromTerraform(name)).toEqual(rule);
  });
});
