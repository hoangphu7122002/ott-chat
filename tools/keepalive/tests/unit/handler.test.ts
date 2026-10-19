import { describe, expect, it } from 'vitest';
import { formatResult, ping, runKeepalive, toSessionPort } from '@keepalive/handler';

const URL_A = 'postgresql://postgres.abc:s3cretpw@aws-0.pooler.supabase.com:6543/postgres';

describe('toSessionPort', () => {
  it('rewrites 6543 to 5432 and keeps credentials', () => {
    const out = new URL(toSessionPort(URL_A));
    expect(out.port).toBe('5432');
    expect(out.username).toBe('postgres.abc');
    expect(out.password).toBe('s3cretpw');
  });
  it('leaves other ports alone', () => {
    expect(new URL(toSessionPort(URL_A.replace(':6543', ':5433'))).port).toBe('5433');
  });
});

describe('logging', () => {
  it('formats only target, ok, ms', () => {
    expect(JSON.parse(formatResult({ target: '/t', ok: true, ms: 5 }))).toEqual({
      target: '/t',
      ok: true,
      ms: 5,
    });
  });

  it('never leaks the URL, even when the connection error echoes it', async () => {
    const lines: string[] = [];
    const connect = () => ({
      run: () => Promise.reject(new Error(`connect failed ${URL_A}`)),
      close: () => Promise.resolve(),
    });
    await expect(
      runKeepalive(
        ['/t'],
        () => Promise.resolve(new Map([['/t', URL_A]])),
        connect,
        (l) => lines.push(l),
      ),
    ).rejects.toThrow('keepalive failed: /t');
    expect(lines).toHaveLength(1);
    expect(lines.join('')).not.toContain('s3cretpw');
    expect(JSON.parse(lines[0] as string)).toMatchObject({ target: '/t', ok: false });
  });

  it('ping reports ok and closes', async () => {
    let closed = false;
    const r = await ping('/t', URL_A, () => ({
      run: () => Promise.resolve(),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    }));
    expect(r.ok).toBe(true);
    expect(closed).toBe(true);
  });
});
