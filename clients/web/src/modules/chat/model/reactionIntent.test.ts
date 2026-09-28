// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/chat/model/reactionIntent.test.ts
import { describe, expect, it } from 'vitest';
import type { ReactionSummaryDto } from '@chat/contract/api/message';
import { confirm, myCode, settle, tap, view } from './reactionIntent';
import type { ReactionIntent } from './reactionIntent';

const none: readonly ReactionSummaryDto[] = [];
const heartMine: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: true }];
const heartOther: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: false }];

function tapped(current: readonly ReactionSummaryDto[], ...codes: string[]): ReactionIntent {
  let intent: ReactionIntent | undefined;
  for (const code of codes) intent = tap(intent, current, code).intent;
  if (!intent) throw new Error('no taps');
  return intent;
}

describe('tap', () => {
  it('at rest: shows the tap at once and starts a request for it', () => {
    const result = tap(undefined, none, 'heart');

    expect(result.send).toEqual({ code: 'heart' });
    expect(view(result.intent)).toEqual(heartMine);
  });

  it('tapping the code already yours removes it (DELETE)', () => {
    const result = tap(undefined, heartMine, 'heart');

    expect(result.send).toEqual({ code: null });
    expect(view(result.intent)).toEqual([]);
  });

  it('Q-9: a second tap while one is in flight is not dropped; the chip shows it, and no second request starts', () => {
    const first = tap(undefined, none, 'heart');
    const second = tap(first.intent, none, 'haha');

    expect(second.send).toBeNull();
    expect(myCode(view(second.intent))).toBe('haha');
    expect(second.intent.inFlight).toBe('heart');
  });

  it('a second tap on the chip the first tap drew removes it, judged against what is shown', () => {
    const intent = tapped(none, 'heart', 'heart');

    expect(intent.wanted).toBeNull();
    expect(view(intent)).toEqual([]);
  });
});

describe('settle', () => {
  it('ok, and the last tap is what was sent: the intent ends on what the server now holds', () => {
    const result = settle(tapped(none, 'heart'), true);

    expect(result).toEqual({ intent: undefined, reactions: heartMine, send: null, resync: false });
  });

  it('Q-9: ok, but a later tap wants something else: send the last tap (last tap wins)', () => {
    const result = settle(tapped(none, 'heart', 'wow', 'haha'), true);

    expect(result.send).toEqual({ code: 'haha' });
    expect(result.intent).toEqual({ confirmed: heartMine, wanted: 'haha', inFlight: 'haha' });
    expect(myCode(result.reactions)).toBe('haha');

    const done = settle(result.intent!, true);
    expect(done.intent).toBeUndefined();
    expect(done.reactions).toEqual([{ code: 'haha', count: 1, mine: true }]);
  });

  it('ok, and taps in between came back to what was sent: no further request', () => {
    const result = settle(tapped(none, 'heart', 'haha', 'heart'), true);

    expect(result.send).toBeNull();
    expect(result.intent).toBeUndefined();
  });

  it('case 2: the request really failed: revert to confirmed, not to a pre-tap snapshot', () => {
    // Someone else's heart arrived (a frame) while the tap was in flight.
    const intent = confirm(tapped(none, 'wow'), heartOther);

    const result = settle(intent, false);

    expect(result.intent).toBeUndefined();
    expect(result.reactions).toEqual(heartOther);
    expect(result.send).toBeNull();
  });

  it('a failure drops coalesced taps too: revert to confirmed, send nothing more', () => {
    const result = settle(tapped(none, 'heart', 'haha'), false);

    expect(result.reactions).toEqual([]);
    expect(result.send).toBeNull();
  });

  it('case 3: applied but the response was lost: a failure always asks for a sync', () => {
    expect(settle(tapped(none, 'heart'), false).resync).toBe(true);
    expect(settle(tapped(none, 'heart'), true).resync).toBe(false);
  });
});

describe('confirm', () => {
  it('case 1: a push or sync updates confirmed, and the chip shows it under the tap', () => {
    const intent = confirm(tapped(none, 'wow'), heartOther);

    expect(intent.confirmed).toEqual(heartOther);
    expect(view(intent)).toEqual([...heartOther, { code: 'wow', count: 1, mine: true }]);
  });

  it('Q-10: a page or sync older than the request in flight does not erase the chip', () => {
    // The page was fetched before the PUT: it says nobody has reacted.
    const intent = confirm(tapped(none, 'angry'), none);

    expect(view(intent)).toEqual([{ code: 'angry', count: 1, mine: true }]);
  });

  it('a confirmed that already equals wanted is shown as is (the overlay adds nothing)', () => {
    const server: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 2, mine: true }];
    const intent = confirm(tapped(none, 'heart'), server);

    expect(view(intent)).toBe(server);
  });

  it('an echo of the request in flight, then its ok, does not double-count', () => {
    const echoed = confirm(tapped(heartOther, 'heart'), [{ code: 'heart', count: 2, mine: true }]);

    expect(settle(echoed, true).reactions).toEqual([{ code: 'heart', count: 2, mine: true }]);
  });
});
