import { expect } from '@playwright/test';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import { PASSWORD, runId } from '@e2e/support/fixtures';
import { sql, rows } from '@e2e/qa/groups-support';

/**
 * Shared setup for the release #14 admin QA round (plan
 * `docs/plan/release-14-admin-phase2.md` §2, D-126). Admin creation, sign-in
 * and the admin URL come from `r13-admin-support.ts`; this file adds the raw
 * HTTP helper, the GoTrue password grant, and moderation seeding by SQL.
 */

const SUPABASE = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export const rid = (): string =>
  runId()
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();

/** A raw API call with an optional bearer token, returning the response. */
export async function call(
  request: APIRequestContext,
  method: 'GET' | 'POST',
  path: string,
  token?: string,
  data?: unknown,
): Promise<APIResponse> {
  return request.fetch(`/api/v1${path}`, {
    method,
    headers: token === undefined ? {} : { Authorization: `Bearer ${token}` },
    ...(data === undefined ? {} : { data }),
  });
}

/** The password grant against local GoTrue; the status is what matters. */
export async function passwordGrant(
  request: APIRequestContext,
  email: string,
): Promise<{ status: number; body: string }> {
  const r = await request.post(`${SUPABASE}/auth/v1/token?grant_type=password`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email, password: PASSWORD },
  });
  return { status: r.status(), body: await r.text() };
}

export interface AdminUser {
  userId: string;
  email: string;
  displayName: string;
  createdAt: string;
  lockedUntil: string | null;
  deleted: boolean;
  isAdmin: boolean;
}
export interface UsersPage {
  items: AdminUser[];
  nextCursor: string | null;
}
export interface ModEntry {
  messageId: string;
  conversationId: string;
  conversationName: string | null;
  senderId: string;
  senderName: string;
  body: string | null;
  reason: string;
  sentAt: string;
  retractedAt: string;
}
export interface ModPage {
  items: ModEntry[];
  nextCursor: string | null;
}

export async function searchUsers(
  request: APIRequestContext,
  token: string,
  q: string,
): Promise<AdminUser[]> {
  const r = await call(request, 'GET', `/admin/users?q=${encodeURIComponent(q)}&limit=100`, token);
  expect(r.status(), await r.text()).toBe(200);
  return ((await r.json()) as UsersPage).items;
}

export function setDisplayName(userId: string, name: string): void {
  sql(`update identity.profiles set display_name = '${name.replace(/'/g, "''")}' where id = '${userId}'`);
}

/** Audit rows for a target, oldest first: [action, actor_id, target_id, reason]. */
export function auditFor(targetId: string): string[][] {
  return rows(
    `select action, actor_id, target_id, coalesce(reason, '<null>') from identity.admin_audit
     where target_id = '${targetId}' order by created_at, id`,
  );
}

export function dropAudit(targetIds: readonly string[]): void {
  if (targetIds.length === 0) return;
  sql(`delete from identity.admin_audit where target_id in (${targetIds.map((i) => `'${i}'`).join(',')})`);
}

/**
 * Seed `count` moderation retractions the way moderation stores them: insert
 * the message, then set retracted_at, retracted_by = null, retracted_reason.
 * `retracted_at` is `base + (count - i) seconds` so index 0 is newest.
 * Returns the message ids newest first.
 */
export function seedModeration(
  conversationId: string,
  senderId: string,
  tag: string,
  count: number,
  baseOffsetDays = 1,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = crypto.randomUUID();
    sql(
      `insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
       values ('${id}', '${conversationId}', '${senderId}', 'text', '${tag} original ${i}', gen_random_uuid())`,
    );
    sql(
      `update chat.messages set retracted_at = now() + interval '${baseOffsetDays} day' + (${count - i} * interval '1 second'),
         retracted_by = null, retracted_reason = '${tag} reason ${i}' where id = '${id}'`,
    );
    out.push(id);
  }
  return out;
}

/** A message the sender retracted themself (retracted_by = sender). */
export function seedSenderRetracted(conversationId: string, senderId: string, tag: string): string {
  const id = crypto.randomUUID();
  sql(
    `insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
     values ('${id}', '${conversationId}', '${senderId}', 'text', '${tag} SENDER-OWN', gen_random_uuid())`,
  );
  sql(
    `update chat.messages set retracted_at = now() + interval '2 day', retracted_by = '${senderId}',
       retracted_reason = '${tag} own reason' where id = '${id}'`,
  );
  return id;
}

export function dropMessages(ids: readonly string[]): void {
  if (ids.length === 0) return;
  sql(`delete from chat.messages where id in (${ids.map((i) => `'${i}'`).join(',')})`);
}
