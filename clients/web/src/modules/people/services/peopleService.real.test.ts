import { describe, expect, it, vi } from 'vitest';
import { createRealPeopleService, SUGGESTIONS_LIMIT } from './peopleService.real';

/** The slice of the http client the service needs — a fake, like contactsService.test.ts. */
const fakeClient = (get: (url: string, config?: unknown) => Promise<{ data: unknown }>) => ({
  get: get as never,
  post: vi.fn() as never,
  put: vi.fn() as never,
  delete: vi.fn() as never,
});

describe('createRealPeopleService — suggestions (D-160)', () => {
  it('asks GET /people/suggestions with the default limit and returns the list', async () => {
    const suggestions = [{ id: 'u2', displayName: 'Bình', avatarUrl: null, mutualCount: 2 }];
    const get = vi.fn().mockResolvedValue({ data: suggestions });
    const service = createRealPeopleService(fakeClient(get));

    const result = await service.listSuggestions();

    expect(get).toHaveBeenCalledWith('/people/suggestions', { params: { limit: String(SUGGESTIONS_LIMIT) } });
    expect(result.ok && result.value).toEqual(suggestions);
  });

  it('passes a chosen limit through', async () => {
    const get = vi.fn().mockResolvedValue({ data: [] });
    await createRealPeopleService(fakeClient(get)).listSuggestions(5);
    expect(get).toHaveBeenCalledWith('/people/suggestions', { params: { limit: '5' } });
  });

  it('a failure is an ApiResult error, not a throw', async () => {
    const get = vi.fn().mockRejectedValue(new Error('network down'));
    const result = await createRealPeopleService(fakeClient(get)).listSuggestions();
    expect(result.ok).toBe(false);
  });
});
