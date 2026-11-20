import { describe, expect, it } from 'vitest';
import { createMockBannedTermsService, seedBannedTerms } from './bannedTermsService';

const NOW = new Date('2026-11-20T12:00:00Z');
const make = () => createMockBannedTermsService(seedBannedTerms(NOW), () => NOW);

const terms = async (service: ReturnType<typeof make>) => {
  const listed = await service.list();
  if (!listed.ok) throw new Error('list failed');
  return listed.value.items;
};

const status = (result: { ok: boolean; error?: { status?: number } }) =>
  result.ok ? 200 : result.error?.status;

describe('mock banned terms', () => {
  it('lists the built-in terms first, locked, then the seeded Vietnamese ones, with the limits', async () => {
    const listed = await make().list();
    expect(listed.ok && listed.value.limits).toEqual({ minLength: 2, maxLength: 50, maxTerms: 500 });
    const items = listed.ok ? listed.value.items : [];
    expect(items.slice(0, 3).every((i) => i.builtin)).toBe(true);
    expect(items.slice(3).every((i) => !i.builtin)).toBe(true);
    expect(items.some((i) => i.term === 'đồ khốn')).toBe(true);
  });

  it('adds a cleaned term and lists it last', async () => {
    const service = make();
    const added = await service.add({ term: '  vô   học ' });
    expect(added.ok && added.value).toMatchObject({
      term: 'vô học',
      builtin: false,
      createdAt: NOW.toISOString(),
    });
    expect((await terms(service)).at(-1)?.term).toBe('vô học');
  });

  it('answers 400 outside the limits and 409 for a duplicate of a custom or a built-in term, as the server does', async () => {
    const service = make();
    expect(status(await service.add({ term: 'a' }))).toBe(400);
    expect(status(await service.add({ term: 'x'.repeat(51) }))).toBe(400);
    expect(status(await service.add({ term: 'DO KHON' }))).toBe(409);
    expect(status(await service.add({ term: 'Idiot' }))).toBe(409);
  });

  it('renames in place; 409 on another term; 404 on an unknown or a built-in id', async () => {
    const service = make();
    const [target] = (await terms(service)).filter((i) => !i.builtin);
    const renamed = await service.rename(target!.id, { term: 'Đồ Khốn!' });
    expect(renamed.ok && renamed.value).toMatchObject({ id: target!.id, term: 'Đồ Khốn!' });
    expect(status(await service.rename(target!.id, { term: 'mat day' }))).toBe(409);
    expect(status(await service.rename('nope', { term: 'abc' }))).toBe(404);
    expect(status(await service.rename('builtin:scam', { term: 'abcd' }))).toBe(404);
  });

  it('removes a custom term; 404 the second time and for a built-in', async () => {
    const service = make();
    const [target] = (await terms(service)).filter((i) => !i.builtin);
    expect(status(await service.remove(target!.id))).toBe(200);
    expect((await terms(service)).some((i) => i.id === target!.id)).toBe(false);
    expect(status(await service.remove(target!.id))).toBe(404);
    expect(status(await service.remove('builtin:scam'))).toBe(404);
  });
});
