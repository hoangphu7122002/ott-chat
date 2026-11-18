import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { AN, BINH, apiFor, findUser, signIn, thread, tokenOf } from './support/fixtures';
import type { Api, ConversationDto } from './support/fixtures';

/**
 * FR-14, D-153 — **a call from one browser to another, through the real stack**:
 * ring → accept → connected → hang up → the call log in both threads.
 *
 * Two independent browser contexts are the two people. Chromium's fake devices
 * stand in for a camera and a microphone, and the fake-UI flag answers the
 * permission prompt, so what runs is the real thing everywhere else: the real
 * `RTCPeerConnection` (loopback, host candidates), the real chat socket, the
 * real relay with its membership and block checks, the real `POST /calls/log`
 * into Postgres.
 *
 * ### It needs a socket
 *
 * The dev server answers `/ws` by default (`tools/dev-server/dev-socket.ts`; `DEV_WS=0`
 * turns it off — see `docs/ops/calls.md`). Without a socket the call buttons stay disabled — signalling
 * has nowhere to go — and this file **fails, saying why**, rather than skipping:
 * a check that skips when its precondition is missing is a check that stops running
 * unnoticed. The one explicit opt-out is `DEV_WS=0` in the test's own environment.
 *
 * ### What it cannot prove
 *
 * Both browsers are on one machine, so there is no NAT between them: STUN and
 * TURN are never exercised, nor Firefox or Safari, nor a phone's WebView, nor
 * audio quality (the fake device plays a tone). `docs/ops/calls.md` lists them.
 *
 * ### One run a minute
 *
 * A run places four calls, and `chat.callInvite` allows six a minute per person (D-148, counted in
 * the dev server's memory). Two runs inside one minute therefore trip the limit, the invite is
 * answered `unavailable: rate_limited`, and the callee's dialog never appears — the limit working,
 * not a bug. Wait a minute between runs, or start the API with a wider rule
 * (`RATE_LIMITS='{"chat.callInvite":{"limit":100,"windowSec":60}}'`).
 *
 * ### Why serial
 *
 * Both people are the same two seeded accounts and a person can be in one call,
 * so parallel tests would ring each other's calls ("busy"). Every test still
 * builds its own state — a fresh direct conversation is the same one every time
 * (one per pair, ever), so assertions look for the call they placed by its
 * outcome, never for "the" call line.
 */

test.describe.configure({ mode: 'serial' });

test.use({
  launchOptions: {
    args: [
      '--lang=en-US',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      // Two contexts on one machine: let them reach each other on loopback instead of through mDNS names.
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  },
});

interface Person {
  readonly page: Page;
  readonly api: Api;
}

/** The text of a call line is `Voice call, 0:07`-shaped; these name the outcome, not the length. */
const VIDEO_CALL_LINE = /^Video call, \d+:\d{2}$/;

async function person(browser: Browser, email: string): Promise<Person> {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  await signIn(page, email);
  return { page, api: apiFor(page.request, await tokenOf(page)) };
}

/** Both people signed in, in one direct conversation, with the call buttons ready — or the test skipped. */
async function setUp(browser: Browser) {
  const an = await person(browser, AN);
  const binh = await person(browser, BINH);
  const peer = await findUser(an.api, 'binh');
  const conversation = (await an.api.post('/conversations', {
    kind: 'direct',
    userId: peer.id,
  })) as ConversationDto;

  // BOTH sockets must be open before anyone dials: an invite to a person whose socket is still
  // opening is answered `unavailable: offline`, which is a race in the test, not a finding.
  for (const { page } of [an, binh]) {
    await page.goto(`/c/${conversation.id}`);
    const voice = page.getByTestId('call-voice');
    await expect(voice).toBeVisible();
    const socketOpen = await expect(voice)
      .not.toHaveAttribute('aria-disabled', 'true', { timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    // Fail, don't skip (see the header): only an explicit `DEV_WS=0` — "I started the API without the
    // socket on purpose" — skips; anything else that leaves the buttons disabled is a broken stack.
    if (!socketOpen && process.env['DEV_WS'] === '0') {
      test.skip(true, 'DEV_WS=0: the API was started without the chat socket (docs/ops/calls.md)');
    }
    expect(
      socketOpen,
      'the call buttons never enabled: the chat socket did not open. Is the dev server older than D-153, or started with DEV_WS=0? (docs/ops/calls.md)',
    ).toBe(true);
  }

  return { an, binh, conversationId: conversation.id };
}

const callScreen = (page: Page): Locator => page.getByTestId('call-screen');
const incoming = (page: Page): Locator => page.getByTestId('incoming-call');

/** The newest call log in a conversation, from the API — the line the thread will draw. */
async function lastCallEvent(
  api: Api,
  conversationId: string,
): Promise<{ outcome: string; media: string; durationSec: number } | null> {
  const page = (await api.get(`/conversations/${conversationId}/messages?limit=20`)) as {
    items: { kind: string; system?: { type: string; outcome: string; media: string; durationSec: number } }[];
  };
  const calls = page.items.filter((m) => m.kind === 'system' && m.system?.type === 'call_ended');
  const newest = calls[0]?.system;
  return newest === undefined
    ? null
    : { outcome: newest.outcome, media: newest.media, durationSec: newest.durationSec };
}

/**
 * The ids of the call lines in the newest page of a conversation. A **set of ids, not a count**: the
 * pair has one conversation forever, so its history grows with every run, and "how many call lines are
 * in the newest 50 messages" stops rising once old lines scroll off the page — which made this test
 * flake once a database had been used a few dozen times.
 */
async function callIds(api: Api, conversationId: string): Promise<Set<string>> {
  const page = (await api.get(`/conversations/${conversationId}/messages?limit=50`)) as {
    items: { kind: string; system?: { type: string; callId?: string } }[];
  };
  const ids = page.items.flatMap((m) =>
    m.kind === 'system' && m.system?.type === 'call_ended' && m.system.callId !== undefined
      ? [m.system.callId]
      : [],
  );
  return new Set(ids);
}

/** How many call lines have appeared since `before` — *this* test's, never an earlier one's. */
async function newCallLines(api: Api, conversationId: string, before: ReadonlySet<string>): Promise<number> {
  return [...(await callIds(api, conversationId))].filter((id) => !before.has(id)).length;
}

/** A remote video that is really playing frames, not an empty element. */
async function remoteVideoPlays(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>(
      '[data-testid="call-screen"] video:not([muted]), [data-testid="call-screen"] video',
    );
    return video !== null && video.videoWidth > 0 && video.readyState >= 2;
  });
}

test('@calls video call: ring → accept → connected → hang up → the call log, in both threads', async ({
  browser,
}) => {
  const { an, binh, conversationId } = await setUp(browser);
  const before = await callIds(an.api, conversationId);

  await test.step('An starts a video call from the thread header', async () => {
    await an.page.getByTestId('call-video').click();
    await expect(callScreen(an.page)).toBeVisible();
  });

  await test.step('Bình sees it ring — on whichever screen he is on — and it is a video call', async () => {
    await expect(incoming(binh.page)).toBeVisible();
    await expect(incoming(binh.page)).toContainText('is video calling you');
    // The caller is told it is ringing, not merely dialling.
    await expect(callScreen(an.page).getByTestId('call-status')).toHaveText('Ringing…');
  });

  await test.step('Bình accepts', async () => {
    await binh.page.getByTestId('incoming-call-accept').click();
    await expect(callScreen(binh.page)).toBeVisible();
  });

  await test.step("both are connected, with the other person's picture playing and the timer running", async () => {
    await expect(callScreen(an.page)).toHaveAttribute('data-phase', 'connected', { timeout: 30_000 });
    await expect(callScreen(binh.page)).toHaveAttribute('data-phase', 'connected', { timeout: 30_000 });
    await expect(callScreen(an.page).getByTestId('call-status')).toHaveText('Connected');
    await expect.poll(() => remoteVideoPlays(an.page), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => remoteVideoPlays(binh.page), { timeout: 15_000 }).toBe(true);
    await expect(callScreen(an.page).getByTestId('call-timer')).toBeVisible();
  });

  await test.step('mute and camera toggle, and say so', async () => {
    const mic = an.page.getByTestId('call-mic');
    await expect(mic).toHaveAttribute('aria-pressed', 'false');
    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
    await expect(mic).toHaveAccessibleName('Unmute');
    await mic.click();

    const camera = an.page.getByTestId('call-camera');
    await camera.click();
    await expect(camera).toHaveAccessibleName('Turn camera on');
    await camera.click();
  });

  await test.step('they talk for a moment, then An hangs up', async () => {
    await expect(callScreen(an.page).getByTestId('call-timer')).not.toHaveText('0:00', { timeout: 10_000 });
    await an.page.getByTestId('call-hangup').click();
    // The caller goes straight back to the thread; the callee reads that it ended.
    await expect(callScreen(an.page)).toBeHidden();
    await expect(callScreen(binh.page).getByTestId('call-status')).toHaveText('Call ended');
  });

  await test.step('the call log is written once, by the caller', async () => {
    await expect.poll(() => newCallLines(an.api, conversationId, before), { timeout: 15_000 }).toBe(1);
    const event = await lastCallEvent(an.api, conversationId);
    expect(event).toMatchObject({ outcome: 'completed', media: 'video' });
    expect(event?.durationSec).toBeGreaterThanOrEqual(1);
  });

  await test.step('and both threads show it as a line in the conversation', async () => {
    for (const { page } of [an, binh]) {
      await page.goto(`/c/${conversationId}`);
      await expect(thread(page).getByText(VIDEO_CALL_LINE).last()).toBeVisible();
    }
  });
});

test('declining: the caller is told, and the thread says "Call declined" to one side and "Declined call" to the other', async ({
  browser,
}) => {
  const { an, binh, conversationId } = await setUp(browser);
  const before = await callIds(an.api, conversationId);

  await an.page.getByTestId('call-voice').click();
  await expect(incoming(binh.page)).toContainText('is calling you');
  await binh.page.getByTestId('incoming-call-decline').click();

  await expect(incoming(binh.page)).toBeHidden();
  await expect(callScreen(an.page).getByTestId('call-status')).toHaveText('Call declined');

  await expect.poll(() => newCallLines(an.api, conversationId, before), { timeout: 15_000 }).toBe(1);
  expect(await lastCallEvent(an.api, conversationId)).toMatchObject({
    outcome: 'declined',
    media: 'voice',
    durationSec: 0,
  });

  await an.page.goto(`/c/${conversationId}`);
  await binh.page.goto(`/c/${conversationId}`);
  await expect(thread(an.page).getByText('Call declined', { exact: true }).last()).toBeVisible();
  await expect(thread(binh.page).getByText('Declined call', { exact: true }).last()).toBeVisible();
});

test('cancelling before an answer stops the ringing and leaves "Missed call" for the callee', async ({
  browser,
}) => {
  const { an, binh, conversationId } = await setUp(browser);
  const before = await callIds(an.api, conversationId);

  await an.page.getByTestId('call-voice').click();
  await expect(incoming(binh.page)).toBeVisible();

  await an.page.getByTestId('call-hangup').click();

  // The ring stops on the other side without anyone touching it.
  await expect(incoming(binh.page)).toBeHidden();
  await expect.poll(() => newCallLines(an.api, conversationId, before), { timeout: 15_000 }).toBe(1);
  expect(await lastCallEvent(an.api, conversationId)).toMatchObject({ outcome: 'missed' });

  await binh.page.goto(`/c/${conversationId}`);
  await expect(thread(binh.page).getByText('Missed call', { exact: true }).last()).toBeVisible();
  await an.page.goto(`/c/${conversationId}`);
  await expect(thread(an.page).getByText('No answer', { exact: true }).last()).toBeVisible();
});

test('a refused microphone explains itself and rings nobody', async ({ browser }) => {
  const { an, binh, conversationId } = await setUp(browser);
  const before = await callIds(an.api, conversationId);
  await an.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
  });

  await an.page.getByTestId('call-voice').click();

  await expect(callScreen(an.page).getByTestId('call-status')).toHaveText(
    'Allow microphone access in your browser to make calls.',
  );
  await expect(incoming(binh.page)).toBeHidden();
  // Nobody was rung, so there is nothing to log.
  await expect.poll(() => newCallLines(an.api, conversationId, before)).toBe(0);
  await an.page.getByTestId('call-close').click();
  await expect(callScreen(an.page)).toBeHidden();
});

test('switched off (CALLS_ENABLED=false): the status probe is a 404 and the thread draws no call buttons', async ({
  browser,
}) => {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  // What a switched-off server answers to every /calls route (`handlers/calls.ts`, unit-tested there).
  let probed = false;
  await page.route('**/api/v1/calls/status', async (route) => {
    probed = true;
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'calls not found' } }),
    });
  });
  await signIn(page, AN);
  const api = apiFor(page.request, await tokenOf(page));
  const peer = await findUser(api, 'binh');
  const conversation = (await api.post('/conversations', {
    kind: 'direct',
    userId: peer.id,
  })) as ConversationDto;

  await page.goto(`/c/${conversation.id}`);

  // The header is there (the info link is its last button) and the call buttons are not.
  await expect(page.getByRole('link', { name: 'Conversation info' })).toBeVisible();
  await expect.poll(() => probed).toBe(true);
  await expect(page.getByTestId('call-voice')).toHaveCount(0);
  await expect(page.getByTestId('call-video')).toHaveCount(0);
});

test('a person who is blocked cannot ring', async ({ browser }) => {
  const { an, binh, conversationId } = await setUp(browser);
  const anId = (await findUser(binh.api, 'an')).id;
  await binh.api.put(`/blocks/${anId}`, {});

  try {
    // A block reaches chat through the event bus (D-130), a second or two later: wait for chat to know,
    // asking the way a blocked message is refused (D-120) rather than reading the table.
    await expect
      .poll(
        () =>
          an.api.status('post', `/conversations/${conversationId}/messages`, {
            clientMsgId: crypto.randomUUID(),
            kind: 'text',
            body: 'probe',
          }),
        { timeout: 30_000 },
      )
      .toBe(403);

    await an.page.goto(`/c/${conversationId}`);
    await an.page.getByTestId('call-voice').click();

    await expect(callScreen(an.page).getByTestId('call-status')).toHaveText('This call cannot be placed.');
    await expect(incoming(binh.page)).toBeHidden();
  } finally {
    await binh.api.del(`/blocks/${anId}`);
    // The unblock travels the same bus: wait until chat knows, so whatever runs next (it is the same pair) is not refused.
    await expect
      .poll(
        () =>
          an.api.status('post', `/conversations/${conversationId}/messages`, {
            clientMsgId: crypto.randomUUID(),
            kind: 'text',
            body: 'probe after unblock',
          }),
        { timeout: 30_000 },
      )
      .toBe(201);
  }
});
