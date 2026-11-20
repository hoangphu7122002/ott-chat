import { describe, expect, it, vi } from 'vitest';
import { isWarmupEvent, WARMUP_REPLY, withWarmup } from '@platform/warmup.js';

describe('warm-up', () => {
  it('short-circuits without calling the handler', async () => {
    const inner = vi.fn(async () => ({ statusCode: 200 }));
    const out = await withWarmup(inner)({ warmup: true });
    expect(out).toBe(WARMUP_REPLY);
    expect(inner).not.toHaveBeenCalled();
  });

  it('passes API Gateway events through', async () => {
    const inner = vi.fn(async () => ({ statusCode: 200 }));
    const http = { version: '2.0', routeKey: 'ANY /x', requestContext: {}, warmup: true };
    const ws = { requestContext: { routeKey: '$default' }, body: '{}' };
    expect(await withWarmup(inner)(http)).toEqual({ statusCode: 200 });
    expect(await withWarmup(inner)(ws)).toEqual({ statusCode: 200 });
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it('does not treat other shapes as warm-up and never throws', () => {
    const bad = [
      undefined,
      null,
      1,
      'warmup',
      [],
      {},
      { warmup: false },
      { warmup: 'true' },
      { warmup: true, a: 1 },
    ];
    for (const event of bad) expect(isWarmupEvent(event)).toBe(false);
    expect(isWarmupEvent({ warmup: true })).toBe(true);
  });

  it('a malformed event reaches the handler, which owns its own errors', async () => {
    const inner = vi.fn(async () => 'x');
    await expect(withWarmup(inner)(null as never)).resolves.toBe('x');
  });
});
