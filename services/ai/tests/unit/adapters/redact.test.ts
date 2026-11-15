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

  it('redacts Google AIza keys, x-goog-api-key headers, and ?key= query params', () => {
    const googleKey = ['AIza', 'Sy', 'Z'.repeat(33)].join('');
    const headerVal = ['goog', 'hdr', 'secret', '999'].join('-');
    const queryVal = ['query', 'secret', '888'].join('-');
    const googleRedactor = createRedactor();

    const rawKey = `Error with ${googleKey}`;
    expect(googleRedactor(rawKey)).not.toContain(googleKey);
    expect(googleRedactor(rawKey)).toContain('[REDACTED]');

    const rawHeader = `{"x-goog-api-key": "${headerVal}"}`;
    expect(googleRedactor(rawHeader)).toBe('{"x-goog-api-key": "[REDACTED]"}');

    const rawUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${queryVal}&alt=json`;
    expect(googleRedactor(rawUrl)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models?key=[REDACTED]&alt=json',
    );
  });
});
