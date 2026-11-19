import type { AccountDeletionDto, AdminDeleteAccountRequest } from '@identity/contract/api/account-deletion';
import type { AdminLockRequest, AdminUserDto, AdminUserPageDto } from '@identity/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiError, ApiResult } from '@admin/api/errors';
import { MOCK_ADMIN_USER_ID } from '@admin/modules/auth/services/adminService';

export interface AccountsQuery {
  readonly q?: string | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** `/admin/users` (D-126). Typed from `@identity/contract/api/admin`, so the mock fails to compile when the contract moves. */
export interface AccountsService {
  list(query: AccountsQuery): Promise<ApiResult<AdminUserPageDto>>;
  /** 204; 409 for yourself or an admin; 404 for an unknown user. */
  lock(userId: string, request: AdminLockRequest): Promise<ApiResult<null>>;
  /** 204; same 409 and 404. */
  unlock(userId: string): Promise<ApiResult<null>>;
  /**
   * `POST /admin/users/:userId/deletion` (FR-1.11) → 202; 409 for yourself or an
   * admin; 404 for an unknown user. Sent again for a `blocked` account it retries.
   */
  deleteAccount(userId: string, request: AdminDeleteAccountRequest): Promise<ApiResult<AccountDeletionDto>>;
}

function createRealAccountsService(): AccountsService {
  return {
    list: ({ q, limit, cursor }) =>
      apiCall(() =>
        httpClient.get<AdminUserPageDto>('/admin/users', {
          // Optional params are left out entirely (exactOptionalPropertyTypes).
          params: { limit, ...(q === undefined ? {} : { q }), ...(cursor === undefined ? {} : { cursor }) },
        }),
      ),
    lock: (userId, request) =>
      apiCall(() =>
        httpClient
          .post(`/admin/users/${encodeURIComponent(userId)}/lock`, request)
          .then(() => ({ data: null })),
      ),
    unlock: (userId) =>
      apiCall(() =>
        httpClient.post(`/admin/users/${encodeURIComponent(userId)}/unlock`).then(() => ({ data: null })),
      ),
    deleteAccount: (userId, request) =>
      apiCall(() =>
        httpClient.post<AccountDeletionDto>(`/admin/users/${encodeURIComponent(userId)}/deletion`, request),
      ),
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Realistic seed, relative to `now` so a "locked until" is always in the future. */
export function seedAccounts(now: Date = new Date()): AdminUserDto[] {
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const person = (
    index: number,
    displayName: string,
    email: string,
    extra: Partial<AdminUserDto> = {},
  ): AdminUserDto => ({
    userId: `mock-user-${String(index).padStart(3, '0')}`,
    email,
    displayName,
    createdAt: at(-index * 2 * DAY),
    lockedUntil: null,
    deleted: false,
    isAdmin: false,
    roles: [],
    deletion: null,
    ...extra,
  });
  const named = [
    person(1, 'Nguyễn Văn An', 'an.nguyen@example.test'),
    person(2, 'Trần Thị Bình', 'binh.tran@example.test', { lockedUntil: at(5 * DAY) }),
    person(3, 'Lê Hoàng Cường', 'cuong.le@example.test'),
    person(4, 'Phạm Minh Đức', 'duc.pham@example.test', {
      deleted: true,
      deletion: {
        status: 'completed',
        steps: { chat: 'done', analytics: 'done', notification: 'done', media: 'done' },
        blockedReason: null,
        requestedAt: at(-3 * DAY),
        completedAt: at(-3 * DAY + HOUR),
        requestedBy: 'admin',
      },
    }),
    person(5, 'Võ Thu Hà', 'ha.vo@example.test', { lockedUntil: at(12 * HOUR) }),
    person(6, 'Đặng Quốc Huy', 'huy.dang@example.test'),
    person(7, '', 'noname@example.test'),
    person(8, 'Bùi Lan Anh', 'lananh.bui@example.test', {
      deleted: true,
      lockedUntil: at(3 * DAY),
      deletion: {
        status: 'blocked',
        steps: { chat: 'done', analytics: 'pending', notification: 'failed', media: 'done' },
        blockedReason: 'notification: timed out',
        requestedAt: at(-1 * DAY),
        completedAt: null,
        requestedBy: 'self',
      },
    }),
  ];
  const admins = [
    {
      ...person(0, 'Mock Admin', 'admin@example.test', { isAdmin: true, roles: ['superadmin'] }),
      userId: MOCK_ADMIN_USER_ID,
    },
    person(9, 'Second Admin', 'admin2@example.test', { isAdmin: true, roles: ['admin'] }),
  ];
  const filler = Array.from({ length: 40 }, (_, i) =>
    person(10 + i, `Mock User ${10 + i}`, `user${10 + i}@example.test`),
  );
  return [...admins, ...named, ...filler].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .toLowerCase();

const failed = (status: number, code: string, message: string): { ok: false; error: ApiError } => ({
  ok: false,
  error: { code, message, status },
});
const refused = (status: number, code: string, message: string): ApiResult<null> =>
  failed(status, code, message);

/** In-memory accounts: lock and unlock mutate the list, so a refetch shows the change. */
export function createMockAccountsService(
  seed: AdminUserDto[] = seedAccounts(),
  options: { readonly myUserId?: string; readonly now?: () => Date } = {},
): AccountsService {
  const accounts = seed.map((a) => ({ ...a }));
  const myUserId = options.myUserId ?? MOCK_ADMIN_USER_ID;
  const now = options.now ?? (() => new Date());

  const target = (userId: string): { user: AdminUserDto } | { failure: ApiResult<null> } => {
    const user = accounts.find((a) => a.userId === userId);
    if (user === undefined) return { failure: refused(404, 'NOT_FOUND', 'No such user.') };
    if (user.isAdmin || user.userId === myUserId) {
      return { failure: refused(409, 'CONFLICT', 'An admin cannot lock themself or another admin.') };
    }
    return { user };
  };
  const set = (user: AdminUserDto, lockedUntil: string | null) => {
    accounts[accounts.indexOf(user)] = { ...user, lockedUntil };
  };

  return {
    list: ({ q, limit, cursor }) => {
      const needle = q === undefined ? '' : fold(q.trim());
      const matching = accounts.filter(
        (a) => needle === '' || fold(a.email).includes(needle) || fold(a.displayName).includes(needle),
      );
      // The mock's cursor is an offset; the real one is opaque, and the UI never reads it.
      const start = cursor === undefined ? 0 : Number(cursor);
      const items = matching.slice(start, start + limit);
      const next = start + items.length;
      return Promise.resolve({
        ok: true,
        value: { items, nextCursor: next < matching.length ? String(next) : null },
      });
    },
    lock: (userId) => {
      const found = target(userId);
      if ('failure' in found) return Promise.resolve(found.failure);
      set(found.user, new Date(now().getTime() + 30 * DAY).toISOString());
      return Promise.resolve({ ok: true, value: null });
    },
    unlock: (userId) => {
      const found = target(userId);
      if ('failure' in found) return Promise.resolve(found.failure);
      set(found.user, null);
      return Promise.resolve({ ok: true, value: null });
    },
    deleteAccount: (userId) => {
      const user = accounts.find((a) => a.userId === userId);
      if (user === undefined) return Promise.resolve(failed(404, 'NOT_FOUND', 'No such user.'));
      if (user.isAdmin || user.userId === myUserId) {
        return Promise.resolve(failed(409, 'CONFLICT', 'An admin cannot delete themself or another admin.'));
      }
      // Idempotent, like the server: a running or finished saga is returned as it is;
      // a blocked one is re-driven, so it restarts as pending.
      const existing = user.deletion;
      if (existing !== null && existing.status !== 'blocked')
        return Promise.resolve({ ok: true, value: existing });
      const started: AccountDeletionDto = {
        status: 'pending',
        steps: { chat: 'pending', analytics: 'pending', notification: 'pending', media: 'pending' },
        blockedReason: null,
        requestedAt: now().toISOString(),
        completedAt: null,
        requestedBy: 'admin',
      };
      accounts[accounts.indexOf(user)] = { ...user, deleted: true, deletion: started };
      return Promise.resolve({ ok: true, value: started });
    },
  };
}

export const accountsService: AccountsService = chooseService(getFeatureFlags().USE_MOCK_ADMIN, {
  mock: () => createMockAccountsService(),
  real: createRealAccountsService,
});
