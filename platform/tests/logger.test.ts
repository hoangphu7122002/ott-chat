import { Writable } from 'node:stream';
import { beforeAll, describe, expect, it } from 'vitest';
import type { createLogger as CreateLogger } from '@platform/logger.js';

const REQUIRED_ENV = {
  DATABASE_URL: 'postgres://localhost/test',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
  SUPABASE_JWT_SECRET: 'test-secret-at-least-this-long',
  AWS_REGION: 'ap-southeast-1',
};

let createLogger: typeof CreateLogger;

beforeAll(async () => {
  Object.assign(process.env, REQUIRED_ENV);
  ({ createLogger } = await import('../src/logger.js'));
});

function capture(): { stream: Writable; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });
  return { stream, lines };
}

describe('createLogger', () => {
  it('carries traceId on every line', () => {
    const { stream, lines } = capture();
    const logger = createLogger('trace-123', stream);

    logger.info('hello');

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!);
    expect(entry.traceId).toBe('trace-123');
    expect(entry.msg).toBe('hello');
  });

  it('redacts a token=abc appearing in the message', () => {
    const { stream, lines } = capture();
    const logger = createLogger('trace-1', stream);

    logger.info('rejected: token=abc');

    const raw = lines[0]!;
    expect(raw).not.toContain('token=abc');
    const entry = JSON.parse(raw);
    expect(entry.msg).toBe('rejected: token=[REDACTED]');
  });

  it('redacts a token= query param inside a logged field, never a full URL with the token', () => {
    const { stream, lines } = capture();
    const logger = createLogger('trace-1', stream);

    logger.warn('client connected', { url: 'wss://host/ws?token=abc123&x=1' });

    const raw = lines[0]!;
    expect(raw).not.toContain('abc123');
    const entry = JSON.parse(raw);
    expect(entry.url).toBe('wss://host/ws?token=[REDACTED]&x=1');
  });

  it('carries error-level lines too', () => {
    const { stream, lines } = capture();
    const logger = createLogger('trace-1', stream);

    logger.error('boom', { cause: 'disconnect' });

    const entry = JSON.parse(lines[0]!);
    expect(entry.level).toBeGreaterThanOrEqual(50);
    expect(entry.cause).toBe('disconnect');
  });
});
