import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { PASSWORD, apiFor, runId } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { register } from '@e2e/qa/privacy-support';
import { sql } from '@e2e/qa/groups-support';

/**
 * Shared setup for the release #13 admin QA round (plan
 * `docs/plan/release-13-web-admin.md` §2, D-125 in `docs/decisions.md` §25).
 *
 * ### Making an admin
 *
 * D-161: an admin is a live `identity.account_roles` row with role 'admin'
 * (D-125's `identity.admins` is legacy). The specs write it by SQL, the way an
 * operator would: register a fresh user (same helper the privacy and r12
 * rounds use), then insert the row. Every run uses fresh users; `dropAdmins`
 * removes the rows afterwards.
 *
 * ### The admin app
 *
 * `clients/admin` is a second Vite app (`@ott/admin`, default port 5174) and
 * `playwright.config.ts` only knows one `baseURL` (the user web, 5173), so
 * every admin-app page here is opened by absolute URL. `ADMIN_BASE_URL`
 * overrides the default, the way `PLAYWRIGHT_BASE_URL` does for the web.
 */
export const ADMIN_URL = process.env.ADMIN_BASE_URL ?? 'http://localhost:5174';

export interface Account {
  readonly email: string;
  readonly token: string;
  readonly id: string;
  readonly api: Api;
}

/** A brand-new signed-up user, not an admin. */
export async function freshAccount(request: APIRequestContext, tag: string): Promise<Account> {
  const u = await register(request, tag);
  return { ...u, api: apiFor(request, u.token) };
}

/** Grant role 'admin' to `userId`, the way an operator would (psql). `email` is kept for callers. */
export function makeAdmin(userId: string, _email: string): void {
  sql(`insert into identity.account_roles (user_id, role) values ('${userId}', 'admin')
       on conflict do nothing`);
}

/** Revoke the way the API does: the grant ends (revoked_at), the row stays. */
export function revokeAdmin(userId: string): void {
  sql(`update identity.account_roles set revoked_at = now()
       where user_id = '${userId}' and role = 'admin' and revoked_at is null and deleted_at is null`);
}

export function dropAdmins(userIds: readonly string[]): void {
  if (userIds.length === 0) return;
  sql(`delete from identity.account_roles
       where role = 'admin' and user_id in (${userIds.map((i) => `'${i}'`).join(',')})`);
}

/** A fresh user who is an ott admin. */
export async function freshAdmin(request: APIRequestContext, tag: string): Promise<Account> {
  const u = await freshAccount(request, tag);
  makeAdmin(u.id, u.email);
  return u;
}

/** The six system routes D-125 puts behind the admin gate, with valid parameters. */
export const SYSTEM_ROUTES = [
  '/analytics/messages-per-day?days=30',
  '/analytics/dau?days=30',
  '/analytics/by-kind?days=30',
  '/analytics/reactions?days=30',
  '/analytics/top-groups?limit=5',
  '/analytics/registrations-per-day?from=2026-08-29&to=2026-09-27',
] as const;

export const BY_USER = '/analytics/admin/by-user';

/** Every route the gate covers: `/admin/me`, the six, and by-user. */
export const ADMIN_ROUTES = ['/admin/me', ...SYSTEM_ROUTES, BY_USER] as const;

export const BAD_AUTH: readonly (readonly [string, Record<string, string>])[] = [
  ['none', {}],
  ['garbage', { Authorization: 'Bearer not-a-jwt' }],
  ['empty', { Authorization: 'Bearer ' }],
  ['basic', { Authorization: 'Basic YWRtaW46YWRtaW4=' }],
];

export async function getStatus(request: APIRequestContext, path: string, token?: string): Promise<number> {
  const headers: Record<string, string> = token === undefined ? {} : { Authorization: `Bearer ${token}` };
  return (await request.get(`/api/v1${path}`, { headers })).status();
}

export interface UserRow {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly messagesSent: number;
  readonly reactionsGiven: number;
  readonly activeDays: number;
}
export interface UserPage {
  readonly items: UserRow[];
  readonly nextCursor: string | null;
}

export async function byUser(api: Api, query = ''): Promise<UserPage> {
  return (await api.get(`${BY_USER}${query}`)) as UserPage;
}

/** Seed one `daily_user_activity` row (the local stack has no consumer, ENV-2). */
export function seedDay(userId: string, day: string, messagesSent: number, reactionsGiven = 0): void {
  sql(`insert into analytics.daily_user_activity
         (day, user_id, messages_sent, text_count, image_count, video_count, document_count, reactions_given)
       values ('${day}', '${userId}', ${messagesSent}, ${messagesSent}, 0, 0, 0, ${reactionsGiven})
       on conflict (day, user_id) do update set messages_sent = excluded.messages_sent,
         text_count = excluded.text_count, reactions_given = excluded.reactions_given`);
}

export function clearActivity(userIds: readonly string[]): void {
  if (userIds.length === 0) return;
  sql(
    `delete from analytics.daily_user_activity where user_id in (${userIds.map((i) => `'${i}'`).join(',')})`,
  );
}

/** Sign in to the admin app (absolute URL; labels as in the web sign-in form). */
export async function adminSignIn(page: Page, email: string): Promise<void> {
  await page.goto(ADMIN_URL);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
}

export const NOT_ADMIN = /not an admin/i;

/** A nav entry: the admin app renders them as buttons, a link would do as well. */
export const navItem = (page: Page, name: RegExp) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name })
    .or(page.getByRole('navigation').getByRole('link', { name }))
    .first();

/** Wait for the admin app to settle after sign-in: either the guard's refusal or a nav. */
export async function adminSettled(page: Page): Promise<void> {
  await expect(page.getByText(NOT_ADMIN).or(navItem(page, /users/i))).toBeVisible({
    timeout: 15000,
  });
}

export { runId };
