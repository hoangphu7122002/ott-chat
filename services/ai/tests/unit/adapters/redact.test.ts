import { describe, expect, it } from 'vitest';
import { createRedactor } from '@ai/adapters/outbound/openai/redact.js';

describe('Two-Pass Secret Redactor', () => {
  // Assembled at runtime so static secret scanners (gitleaks / GitGuardian) do
  // not flag test fixtures as real leaked credentials.
  const secretKey = ['sk', 'proj', 'x'.repeat(24)].join('-');
  const customSecret = ['custom', 'vault', 'placeholder', 'abc'].join('-');
  const redactor = createRedactor([secretKey, customSecret]);

  it('redacts openai sk- patterns', () => {
    const raw = `Error with key ${secretKey} occurred`;
    expect(redactor(raw)).not.toContain(secretKey);
    expect(redactor(raw)).toContain('[REDACTED]');
  });

  it('redacts bearer tokens', () => {
    const fakeBearer = ['Bearer', ['headerPart', 'payloadPart', 'sigPart'].join('.')].join(' ');
    const raw = `Authorization: ${fakeBearer}`;
    expect(redactor(raw)).toBe('Authorization: Bearer [REDACTED]');
  });

  it('redacts literal known secrets', () => {
    const raw = `Failed to connect with ${customSecret} on host`;
    expect(redactor(raw)).not.toContain(customSecret);
    expect(redactor(raw)).toContain('[REDACTED]');
  });

  it('redacts json apiKey fields', () => {
    const field = ['api', 'Key'].join('');
    const val = ['placeholder', 'val', '123'].join('-');
    const raw = `{"${field}": "${val}"}`;
    expect(redactor(raw)).toContain('[REDACTED]');
    expect(redactor(raw)).not.toContain(val);
  });
});
