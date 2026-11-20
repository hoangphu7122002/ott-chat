import { describe, expect, it, vi } from 'vitest';
import { createMockPeopleService } from './peopleService.mock';
import { createRealPeopleService } from './peopleService.real';

/** F1 (FR-1.17, D-175): the friend QR through the mock and the real service. */
const ME = 'me';

describe('mock people — friend QR', () => {
  it('mints one token on first use and returns the same one afterwards', async () => {
    const service = createMockPeopleService(ME);
    const first = await service.getMyQr();
    const second = await service.getMyQr();
    expect(first.ok && second.ok && first.value.token === second.value.token).toBe(true);
    expect(first.ok && first.value.token).toMatch(/^[A-Za-z0-9_-]{22,}$/);
  });

  it('regenerating kills the old token and the new one resolves to me', async () => {
    const service = createMockPeopleService(ME);
    const old = await service.getMyQr();
    const fresh = await service.rotateMyQr();
    if (!old.ok || !fresh.ok) throw new Error('setup');
    expect(fresh.value.token).not.toBe(old.value.token);
    expect((await service.getUserByQr(old.value.token)).ok).toBe(false);
    const found = await service.getUserByQr(fresh.value.token);
    expect(found.ok && found.value.id).toBe(ME);
  });

  it('resolves a seeded person, with the friendship state the profile would show', async () => {
    const service = createMockPeopleService(ME);
    const found = await service.getUserByQr('seed-qr-seed-dung'.padEnd(32, '0'));
    expect(found.ok && found.value).toMatchObject({ id: 'seed-dung', friendship: 'none' });
  });

  it('answers one NOT_FOUND for any unknown token', async () => {
    const service = createMockPeopleService(ME);
    const a = await service.getUserByQr('x');
    const b = await service.getUserByQr('Z'.repeat(32));
    expect(a).toEqual(b);
    expect(!a.ok && a.error.code).toBe('NOT_FOUND');
  });
});

describe('createRealPeopleService — friend QR', () => {
  const client = (overrides: Record<string, unknown>) => ({
    get: vi.fn() as never,
    post: vi.fn() as never,
    put: vi.fn() as never,
    delete: vi.fn() as never,
    ...overrides,
  });

  it('GET /me/qr and POST /me/qr/rotate', async () => {
    const get = vi.fn().mockResolvedValue({ data: { token: 'a'.repeat(32) } });
    const post = vi.fn().mockResolvedValue({ data: { token: 'b'.repeat(32) } });
    const service = createRealPeopleService(client({ get, post }));
    const mine = await service.getMyQr();
    const rotated = await service.rotateMyQr();
    expect(get).toHaveBeenCalledWith('/me/qr');
    expect(post).toHaveBeenCalledWith('/me/qr/rotate');
    expect(mine.ok && mine.value.token).toBe('a'.repeat(32));
    expect(rotated.ok && rotated.value.token).toBe('b'.repeat(32));
  });

  it('GET /users/by-qr/:token, with the token encoded', async () => {
    const get = vi.fn().mockResolvedValue({ data: { id: 'u1' } });
    await createRealPeopleService(client({ get })).getUserByQr('a/b c');
    expect(get).toHaveBeenCalledWith('/users/by-qr/a%2Fb%20c');
  });

  it('a failure is an ApiResult error, not a throw', async () => {
    const get = vi.fn().mockRejectedValue(new Error('down'));
    expect((await createRealPeopleService(client({ get })).getUserByQr('t')).ok).toBe(false);
  });
});
