import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RETENTION_DAYS, STALE_AFTER_HOURS } from '@backup/naming';

/**
 * The retention numbers exist twice: as S3 lifecycle rules (Terraform) that do the deleting, and
 * in naming.ts that the tests and the restore tooling reason with. They are written twice because
 * one is infrastructure and one is code; this is what stops them drifting apart unnoticed.
 */
const variables = readFileSync(
  new URL('../../../../terraform/modules/backup/variables.tf', import.meta.url),
  'utf8',
);

function defaultOf(name: string): number {
  const block = new RegExp(`variable "${name}" \\{[^}]*?default\\s*=\\s*(\\d+)`, 's').exec(variables);
  if (!block) throw new Error(`no default for ${name}`);
  return Number(block[1]);
}

describe('terraform/modules/backup mirrors tools/backup/src/naming.ts', () => {
  it('daily retention', () => expect(defaultOf('daily_retention_days')).toBe(RETENTION_DAYS.daily));
  it('weekly retention', () => expect(defaultOf('weekly_retention_days')).toBe(RETENTION_DAYS.weekly));
  it('staleness window', () => expect(defaultOf('stale_after_hours')).toBe(STALE_AFTER_HOURS));
});
