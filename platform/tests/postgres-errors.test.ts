import { describe, expect, it } from 'vitest';
import { isConnectionError, toAppError, toAppErrorRedacted } from '@ott/platform/postgres';

const withCode = (code: string, message = 'boom') => Object.assign(new Error(message), { code });

describe('isConnectionError', () => {
  it.each([
    'CONNECT_TIMEOUT',
    'CONNECTION_CLOSED',
    'CONNECTION_DESTROYED',
    'CONNECTION_ENDED',
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EAI_AGAIN',
    '57P01',
    '57P03',
    '53300',
    '08006',
  ])('is true for code %s', (code) => {
    expect(isConnectionError(withCode(code))).toBe(true);
  });

  it.each(['Connection terminated unexpectedly', 'timeout exceeded when trying to connect'])(
    'is true for the message %j',
    (message) => {
      expect(isConnectionError(new Error(message))).toBe(true);
    },
  );

  it('finds a connection error wrapped in `cause` (drizzle)', () => {
    expect(isConnectionError(new Error('Failed query', { cause: withCode('ECONNRESET') }))).toBe(true);
  });

  it.each(['23505', '23503', '22P02', '42601', '42P01', '40001'])(
    'is false for constraint, data and SQL error %s',
    (code) => {
      expect(isConnectionError(withCode(code))).toBe(false);
    },
  );

  it('is false for non-errors and plain errors', () => {
    expect(isConnectionError(undefined)).toBe(false);
    expect(isConnectionError('ECONNRESET')).toBe(false);
    expect(isConnectionError(new Error('nope'))).toBe(false);
  });
});

describe('toAppError', () => {
  it('maps a connection failure to UNAVAILABLE with a generic message and retryAfterSec', () => {
    const result = toAppError('findById', withCode('CONNECT_TIMEOUT', 'write CONNECT_TIMEOUT db.host:5432'));
    expect(result.code).toBe('UNAVAILABLE');
    expect(result.message).toBe('service temporarily unavailable');
    expect(result.message).not.toContain('db.host');
    expect(result.detail).toEqual({ retryAfterSec: 2 });
  });

  it('keeps a constraint violation INTERNAL, with its pg code', () => {
    const result = toAppError('insert', withCode('23505', 'duplicate key'));
    expect(result.code).toBe('INTERNAL');
    expect(result.detail).toEqual({ pgCode: '23505' });
  });
});

describe('toAppErrorRedacted', () => {
  const secret = 'S3cr3t-T0ken_abcdefghijklmnop';

  it('removes the secret from the message, the nested cause and a connection warning on stderr', () => {
    const cause = withCode('23505', `duplicate key, params: ${secret}`);
    const error = Object.assign(new Error(`Failed query: insert ... params: ${secret}`), { cause });
    const mapped = toAppErrorRedacted('rotate', error, [secret]);
    expect(JSON.stringify(mapped)).not.toContain(secret);
    expect(mapped.message).toContain('[redacted]');

    const writes: string[] = [];
    const original = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      toAppErrorRedacted('rotate', withCode('ECONNRESET', `query with ${secret} failed`), [secret]);
    } finally {
      process.stderr.write = original;
    }
    expect(writes.join('')).toContain('database unavailable');
    expect(writes.join('')).not.toContain(secret);
  });

  it('keeps the pg code, and an empty secret changes nothing', () => {
    const mapped = toAppErrorRedacted('x', withCode('23505', 'dup'), ['']);
    expect(mapped.detail).toEqual({ pgCode: '23505' });
    expect(mapped.message).toBe('x: dup');
  });
});
