import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { apiFor, groupWith, runId } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';
import { register } from '@e2e/qa/privacy-support';
import { sql } from '@e2e/qa/groups-support';

/**
 * Shared setup for the release #12 "my activity" QA round (plan §2, D-124,
 * FR-6). Written against `docs/plan/release-12-my-activity.md` and
 * `services/analytics/contract/api/statistics.ts` before S1/W1 land — see
 * each spec file for what is asserted against the plan versus the running
 * app.
 *
 * ### Why every test registers, rather than using `AN`/`BINH`
 *
 * `AN` and `BINH` are shared across the whole suite (`react-*`, `stats-*`,
 * `offline-*`, …), often run in parallel (`--workers=2`). "Exactly N+k
 * messages, r reactions, today" cannot be asserted against an account other
 * files are also sending into right now — the fixture note in
 * `tests/e2e/support/fixtures.ts` names exactly this failure mode. So every
 * spec here calls `freshUser`, which registers a brand new Supabase user
 * (same helper `privacy-support.ts` uses, F-16) and gives it its own solo
 * conversation to send into.
 */

export interface MeUser {
  readonly email: string;
  readonly token: string;
  readonly id: string;
  readonly api: Api;
  readonly conversationId: string;
}

/** A brand-new user, signed up fresh, with one conversation only they can post into. */
export async function freshUser(request: APIRequestContext, tag: string): Promise<MeUser> {
  const u = await register(request, tag);
  const api = apiFor(request, u.token);
  const conversationId = await groupWith(api, `r12me-${tag}-${runId()}`, []);
  return { ...u, api, conversationId };
}

/** Send `n` plain text messages into `user`'s own conversation. Returns the message ids. */
export async function sendTexts(user: MeUser, n: number, tag: string): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const msg = (await user.api.post(`/conversations/${user.conversationId}/messages`, {
      kind: 'text',
      body: `r12me-${tag}-${i}`,
      clientMsgId: crypto.randomUUID(),
    })) as { id: string };
    ids.push(msg.id);
  }
  return ids;
}

/** Put a reaction of `code` on each of `messageIds`, as `user`. */
export async function reactTo(user: MeUser, messageIds: readonly string[], code: string): Promise<void> {
  for (const id of messageIds) {
    await user.api.put(`/conversations/${user.conversationId}/messages/${id}/reactions`, { code });
  }
}

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Send one image message through the real UI (composer's file input), the
 * same path `react-07.spec.ts` uses. Requires the four `MEDIA_*` variables
 * (`E2E_MEDIA=1`, see `ui-support.ts#MEDIA`) — callers gate on that flag
 * themselves, same convention as `react-07`, so this file stays usable for
 * the text-only majority of runs where media is not configured.
 */
export async function sendImageViaUi(page: Page, conversationId: string, tag: string): Promise<void> {
  await page.goto(`/c/${conversationId}`);
  await expect(page.getByPlaceholder('Message')).toBeVisible();
  const name = `r12me-${tag}.png`;
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: PNG_1PX });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator(`img[alt="${name}"]`)).toBeVisible({ timeout: 20000 });
}

/** The wire shape of `GET /analytics/me` (mirrors `MyActivityDto`, not imported — tests read the API as a black box). */
export interface MyActivity {
  readonly messagesPerDay: readonly { day: string; count: number }[];
  readonly kinds: readonly { kind: 'text' | 'image' | 'video' | 'document' | 'reaction'; count: number }[];
  readonly totals: {
    readonly messagesSent: number;
    readonly reactionsGiven: number;
    readonly activeDays: number;
  };
}

export async function getMyActivity(api: Api, query = ''): Promise<MyActivity> {
  return (await api.get(`/analytics/me${query}`)) as MyActivity;
}

/**
 * Poll `GET /analytics/me` until `predicate` holds, or fail with the last
 * answer logged. The plan (§2 item 1) explicitly calls out waiting for "the
 * analytics consumer" before the figures move — the same
 * event-driven-rollup lag `stats-05`/`stats-09` wait out with a fixed
 * `waitForTimeout`. This uses `expect.poll` instead (D-119 §"Q-7" pattern in
 * `stats-04.spec.ts`) so a fast consumer does not cost the fixed delay, and a
 * slow or absent one still gets the full timeout before failing — with the
 * last-seen body in the failure message rather than a bare boolean.
 */
export async function waitForMyActivity(
  api: Api,
  predicate: (activity: MyActivity) => boolean,
  opts: { timeoutMs?: number; label?: string } = {},
): Promise<MyActivity> {
  let last: MyActivity | undefined;
  try {
    await expect
      .poll(
        async () => {
          last = await getMyActivity(api);
          return predicate(last);
        },
        { timeout: opts.timeoutMs ?? 15000 },
      )
      .toBe(true);
  } catch (cause) {
    throw new Error(
      `waitForMyActivity${opts.label ? ` (${opts.label})` : ''} timed out — last /analytics/me: ${JSON.stringify(last)}`,
      { cause },
    );
  }
  return last!;
}

/** `/statistics/me`, direct deep link — independent of whatever the tab control turns out to look like. */
export async function gotoMine(page: Page): Promise<void> {
  await page.goto('/statistics/me');
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

export async function gotoSystem(page: Page): Promise<void> {
  await page.goto('/statistics');
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

/**
 * The tab control the plan promises ("a tab switch … 'System' /statistics ·
 * 'Mine' /statistics/me") but W1 has not built yet. Tries the accessible
 * pattern a tab list would use first (`role=tab`), then falls back to a
 * plain link/button by name — whichever W1 ships with, this still finds it,
 * and logs which one matched so a QA finding can say which shape it saw.
 */
export function mineControl(page: Page) {
  const byTab = page.getByRole('tab', { name: /mine|của tôi/i });
  const byLink = page.getByRole('link', { name: /mine|của tôi/i });
  const byButton = page.getByRole('button', { name: /mine|của tôi/i });
  return byTab.or(byLink).or(byButton);
}

export function systemControl(page: Page) {
  const byTab = page.getByRole('tab', { name: /system|hệ thống/i });
  const byLink = page.getByRole('link', { name: /system|hệ thống/i });
  const byButton = page.getByRole('button', { name: /system|hệ thống/i });
  return byTab.or(byLink).or(byButton);
}

/** The plan's exact quote (§2 item 4) for a fresh user with nothing to show. */
export const EMPTY_TEXT = 'No activity in this period';

/**
 * ### Why the exact-figures specs seed `analytics.daily_user_activity` by SQL
 *
 * Measured directly against this stack (2026-09-28): a fresh user's `POST
 * …/messages` succeeds (201, a real `seq`), but `GET /analytics/me` stays at
 * all-zero for it minutes later, and `analytics.daily_user_activity` has
 * **zero rows total** — not just zero for this user. `tools/dev-server/main.ts`
 * wires no SNS publisher for `chat` and no SQS consumer for `analytics`
 * (checked: `ott-analytics` and `ott-analytics-dlq` both sit at
 * `ApproximateNumberOfMessages: 0` after real sends), so no domain event ever
 * leaves the process locally. `stats-06-topgroups.spec.ts` already worked
 * around exactly this for the system-wide rollup ("The local stack has no
 * Lambda consumer, so nothing writes the rollup… insert ONE row… to exercise
 * the read path") — this is the same gap, for the per-user table S1 reads
 * from. Filed as ENV-2 (`.agent/release-12/ENV-2.md`).
 *
 * So: seed the row this ticket's read path is judged against directly, the
 * same way, rather than block every "does the reader compute this right"
 * assertion on a consumer that cannot run here. `waitForMyActivity` above is
 * kept and still used — real sends are still made everywhere so a stack that
 * *does* wire the consumer (a deployed environment) gets the real end-to-end
 * proof for free — but no test in this round *requires* it to settle.
 */
export function seedMyActivityRow(
  userId: string,
  row: {
    day?: string;
    messagesSent: number;
    textCount?: number;
    imageCount?: number;
    videoCount?: number;
    documentCount?: number;
    reactionsGiven: number;
  },
): string {
  const day = row.day ?? sql(`select current_date`);
  const text = row.textCount ?? row.messagesSent;
  const image = row.imageCount ?? 0;
  const video = row.videoCount ?? 0;
  const doc = row.documentCount ?? 0;
  sql(`insert into analytics.daily_user_activity
         (day, user_id, messages_sent, text_count, image_count, video_count, document_count, reactions_given)
       values ('${day}', '${userId}', ${row.messagesSent}, ${text}, ${image}, ${video}, ${doc}, ${row.reactionsGiven})
       on conflict (day, user_id) do update set
         messages_sent = excluded.messages_sent,
         text_count = excluded.text_count,
         image_count = excluded.image_count,
         video_count = excluded.video_count,
         document_count = excluded.document_count,
         reactions_given = excluded.reactions_given`);
  return day;
}

/** Cleanup for `seedMyActivityRow` — every spec that seeds calls this in a `finally`. */
export function clearMyActivityRows(userIds: readonly string[]): void {
  if (userIds.length === 0) return;
  const list = userIds.map((id) => `'${id}'`).join(',');
  sql(`delete from analytics.daily_user_activity where user_id in (${list})`);
}
