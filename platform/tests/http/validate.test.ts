import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { idSchema, parseWith, positionSchema } from '@ott/platform/http';

describe('idSchema (W-14)', () => {
  it('accepts a UUID of any version', () => {
    expect(idSchema.safeParse('0192f1a4-7b3c-7d2e-8f00-123456789abc').success).toBe(true);
    expect(idSchema.safeParse('3127007e-1d2b-4c5a-9e8f-0a1b2c3d4e5f').success).toBe(true);
  });

  it.each(['', 'user-2', 'not-a-uuid', '0192f1a4-7b3c-7d2e-8f00-123456789abcd'])('rejects %j', (value) => {
    expect(idSchema.safeParse(value).success).toBe(false);
  });

  it('turns a bad body id into INVALID (400), not a store error', () => {
    const result = parseWith(idSchema, 'nope');
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});

describe('parseWith — NUL (W-14)', () => {
  const schema = z.object({ body: z.string(), tags: z.array(z.string()) });

  it('refuses a U+0000 anywhere in the input, as INVALID — Postgres text cannot store it', () => {
    for (const input of [
      { body: 'a\u0000b', tags: [] },
      { body: 'ok', tags: ['x\u0000'] },
      { body: 'ok', tags: [], ['k\u0000']: 1 },
    ]) {
      const result = parseWith(schema, input);
      expect(!result.ok && result.error.code).toBe('INVALID');
    }
  });

  it('passes ordinary text, emoji included', () => {
    expect(parseWith(schema, { body: 'hi 👨‍👩‍👧‍👦', tags: ['a'] }).ok).toBe(true);
  });
});

describe('positionSchema (W-14)', () => {
  it('accepts 0 and a safe integer', () => {
    expect(positionSchema.safeParse(0).success).toBe(true);
    expect(positionSchema.safeParse(Number.MAX_SAFE_INTEGER).success).toBe(true);
  });

  it.each([-1, 1.5, 1e30, Number.MAX_SAFE_INTEGER + 2])('rejects %d', (value) => {
    expect(positionSchema.safeParse(value).success).toBe(false);
  });
});
