import type { BannedTermDto, BannedTermListDto, BannedTermRequest } from '@chat/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiError, ApiResult } from '@admin/api/errors';
import { DEFAULT_LIMITS, cleanTerm, foldTerm } from '@admin/modules/bannedTerms/model/terms';

/**
 * `/admin/moderation/terms` (FR-7.1, D-187): the editable banned-term list. Typed from
 * `@chat/contract/api/admin`, so the mock fails to compile when the contract moves.
 */
export interface BannedTermsService {
  /** Built-in terms first (read-only, `builtin: true`), then the editable ones, oldest first. */
  list(): Promise<ApiResult<BannedTermListDto>>;
  /** 201. 400 outside the limits, 409 a duplicate of a live or built-in term. */
  add(request: BannedTermRequest): Promise<ApiResult<BannedTermDto>>;
  /** Renames in place. 404, 409, 400 as above. */
  rename(id: string, request: BannedTermRequest): Promise<ApiResult<BannedTermDto>>;
  /** 204. 404 for an unknown or already removed id. */
  remove(id: string): Promise<ApiResult<null>>;
}

function createRealBannedTermsService(): BannedTermsService {
  return {
    list: () => apiCall(() => httpClient.get<BannedTermListDto>('/admin/moderation/terms')),
    add: (request) => apiCall(() => httpClient.post<BannedTermDto>('/admin/moderation/terms', request)),
    rename: (id, request) =>
      apiCall(() =>
        httpClient.put<BannedTermDto>(`/admin/moderation/terms/${encodeURIComponent(id)}`, request),
      ),
    remove: (id) =>
      apiCall(() =>
        httpClient.delete(`/admin/moderation/terms/${encodeURIComponent(id)}`).then(() => ({ data: null })),
      ),
  };
}

const BUILT_IN = ['idiot', 'scam', 'stupid'];
const SEED = ['địt mẹ mày', 'đụ má', 'đồ khốn', 'thằng khốn', 'khốn nạn', 'chó chết', 'ngu ngốc', 'mất dạy'];

const failed = (status: number, code: string, message: string): { ok: false; error: ApiError } => ({
  ok: false,
  error: { code, message, status },
});

/** The seeded list as the server starts: the built-in floor, then Vietnamese terms with no author. */
export function seedBannedTerms(now: Date = new Date()): BannedTermDto[] {
  const at = now.toISOString();
  return [
    ...BUILT_IN.map((term) => ({
      id: `builtin:${term}`,
      term,
      builtin: true,
      createdAt: null,
      updatedAt: null,
    })),
    ...SEED.map((term, index) => ({
      id: `mock-term-${String(index).padStart(3, '0')}`,
      term,
      builtin: false,
      createdAt: at,
      updatedAt: at,
    })),
  ];
}

/**
 * In-memory terms that answer like the server: the same limits, a folded duplicate (also of a
 * built-in term) is 409, an unknown id is 404, and a built-in id is never editable (404).
 */
export function createMockBannedTermsService(
  seed: BannedTermDto[] = seedBannedTerms(),
  now: () => Date = () => new Date(),
): BannedTermsService {
  let items = seed.map((item) => ({ ...item }));
  let counter = items.length;
  const refuse = (raw: string, exceptId: string | null): { ok: false; error: ApiError } | string => {
    const term = cleanTerm(raw);
    const length = [...term].length;
    if (length < DEFAULT_LIMITS.minLength || [...foldTerm(term)].length < DEFAULT_LIMITS.minLength) {
      return failed(400, 'INVALID', 'a banned term is too short');
    }
    if (length > DEFAULT_LIMITS.maxLength) return failed(400, 'INVALID', 'a banned term is too long');
    if (items.some((item) => item.id !== exceptId && foldTerm(item.term) === foldTerm(term))) {
      return failed(409, 'CONFLICT', `"${term}" is already on the list`);
    }
    return term;
  };
  return {
    list: () =>
      Promise.resolve({
        ok: true,
        value: { items: items.map((item) => ({ ...item })), limits: DEFAULT_LIMITS },
      }),
    add: ({ term: raw }) => {
      const checked = refuse(raw, null);
      if (typeof checked !== 'string') return Promise.resolve(checked);
      if (items.filter((item) => !item.builtin).length >= DEFAULT_LIMITS.maxTerms) {
        return Promise.resolve(failed(400, 'INVALID', 'the list is full'));
      }
      counter += 1;
      const stamp = now().toISOString();
      const created: BannedTermDto = {
        id: `mock-term-${String(counter).padStart(3, '0')}`,
        term: checked,
        builtin: false,
        createdAt: stamp,
        updatedAt: stamp,
      };
      items = [...items, created];
      return Promise.resolve({ ok: true, value: { ...created } });
    },
    rename: (id, { term: raw }) => {
      const current = items.find((item) => item.id === id && !item.builtin);
      if (current === undefined) return Promise.resolve(failed(404, 'NOT_FOUND', 'banned term not found'));
      const checked = refuse(raw, id);
      if (typeof checked !== 'string') return Promise.resolve(checked);
      const next = { ...current, term: checked, updatedAt: now().toISOString() };
      items = items.map((item) => (item.id === id ? next : item));
      return Promise.resolve({ ok: true, value: { ...next } });
    },
    remove: (id) => {
      if (!items.some((item) => item.id === id && !item.builtin)) {
        return Promise.resolve(failed(404, 'NOT_FOUND', 'banned term not found'));
      }
      items = items.filter((item) => item.id !== id);
      return Promise.resolve({ ok: true, value: null });
    },
  };
}

export const bannedTermsService: BannedTermsService = chooseService(getFeatureFlags().USE_MOCK_ADMIN, {
  mock: () => createMockBannedTermsService(),
  real: createRealBannedTermsService,
});
