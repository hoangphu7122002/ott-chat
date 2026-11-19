import { describe, expect, it } from 'vitest';
import type { CallSignalDto } from '@chat/contract/api/call';
import {
  CONNECT_TIMEOUT_MS,
  ENDED_LINGER_MS,
  PROBLEM_LINGER_MS,
  RECONNECT_GRACE_MS,
  RING_TIMEOUT_MS,
  callReducer,
  createCallState,
} from './call-machine';
import type { CallEffect, CallEvent, CallState } from './call-machine';

const ME = 'user-b';
const PEER = 'user-a';
const CONV = 'convo-1';
const CALL = 'call-1';
const T0 = 1_000_000;

/** Applies events in order and keeps every effect, so a test reads as a story. */
function run(initial: CallState, ...events: CallEvent[]): { state: CallState; effects: CallEffect[] } {
  let state = initial;
  const effects: CallEffect[] = [];
  for (const event of events) {
    const step = callReducer(state, event);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

const idle = (self = ME) => createCallState(self);
const start = (
  media: 'voice' | 'video' = 'voice',
  otherTabBusy = false,
  now = T0,
  peerUserId = PEER,
): CallEvent => ({
  type: 'start',
  callId: CALL,
  conversationId: CONV,
  peerUserId,
  media,
  now,
  otherTabBusy,
});
const signal = (s: CallSignalDto, now = T0, from = PEER, callId = CALL, otherTabBusy = false): CallEvent => ({
  type: 'signal',
  fromUserId: from,
  conversationId: CONV,
  callId,
  signal: s,
  now,
  otherTabBusy,
});
const mediaReady = (hasVideo = false, now = T0): CallEvent => ({ type: 'media-ready', hasVideo, now });

const sends = (effects: readonly CallEffect[]): CallSignalDto[] =>
  effects.flatMap((e) => (e.type === 'send' ? [e.signal] : []));
const logs = (effects: readonly CallEffect[]) => effects.filter((e) => e.type === 'log-call');

describe('outgoing call (the caller)', () => {
  it('does not ring anyone until the devices are open: the invite follows media-ready', () => {
    const asked = run(idle(PEER), start('video'));
    expect(asked.state).toMatchObject({ phase: 'outgoing', acquiringMedia: true, inviteSent: false });
    expect(asked.effects).toContainEqual({ type: 'acquire-media', video: true });
    expect(sends(asked.effects)).toEqual([]);

    const ready = run(asked.state, mediaReady(true));
    expect(sends(ready.effects)).toEqual([{ kind: 'invite', media: 'video' }]);
    expect(ready.state).toMatchObject({ inviteSent: true, cameraOn: true, deadlineMs: T0 + RING_TIMEOUT_MS });
    expect(ready.effects).toContainEqual({ type: 'ring', mode: 'outgoing' });
  });

  it('rings → accepted → negotiates as the caller → connected', () => {
    const call = run(
      idle(),
      start(),
      mediaReady(),
      signal({ kind: 'ringing' }),
      signal({ kind: 'accept' }, T0 + 5000),
    );
    expect(call.state.phase).toBe('connecting');
    expect(call.effects).toContainEqual({ type: 'negotiate', role: 'caller' });
    expect(call.state.deadlineMs).toBe(T0 + 5000 + CONNECT_TIMEOUT_MS);

    const connected = run(call.state, { type: 'peer-state', state: 'connected', now: T0 + 6000 });
    expect(connected.state).toMatchObject({ phase: 'connected', connectedAtMs: T0 + 6000, deadlineMs: null });
  });

  it('logs "completed" with the talking time when the caller hangs up a connected call', () => {
    const connected = run(idle(), start(), mediaReady(), signal({ kind: 'accept' }), {
      type: 'peer-state',
      state: 'connected',
      now: T0 + 1000,
    }).state;

    const ended = run(connected, { type: 'hangup', now: T0 + 1000 + 192_000 });

    expect(sends(ended.effects)).toEqual([{ kind: 'hangup' }]);
    expect(logs(ended.effects)).toEqual([
      {
        type: 'log-call',
        conversationId: CONV,
        callId: CALL,
        media: 'voice',
        outcome: 'completed',
        durationSec: 192,
      },
    ]);
    expect(ended.effects).toContainEqual({ type: 'close-peer' });
    expect(ended.effects).toContainEqual({ type: 'lease', action: 'release' });
    // Quiet: the person ended it themselves, so the screen returns to the thread at once.
    expect(ended.state.phase).toBe('idle');
  });

  it('logs "completed" when the callee hangs up, with the same duration', () => {
    const connected = run(idle(), start(), mediaReady(), signal({ kind: 'accept' }), {
      type: 'peer-state',
      state: 'connected',
      now: T0,
    }).state;
    const ended = run(connected, signal({ kind: 'hangup' }, T0 + 61_999));
    expect(ended.state).toMatchObject({ phase: 'ended', endReason: 'remote-hangup', durationSec: 61 });
    expect(logs(ended.effects)).toHaveLength(1);
    expect(sends(ended.effects)).toEqual([]); // the other side hung up: nothing to tell it
  });

  it('cancelling before an answer sends a cancel and logs a missed call', () => {
    const ringing = run(idle(), start(), mediaReady()).state;
    const ended = run(ringing, { type: 'hangup', now: T0 + 3000 });
    expect(sends(ended.effects)).toEqual([{ kind: 'cancel' }]);
    expect(logs(ended.effects)).toEqual([expect.objectContaining({ outcome: 'missed', durationSec: 0 })]);
  });

  it('cancelling while the permission prompt is still open sends nothing and logs nothing', () => {
    const prompting = run(idle(), start()).state;
    const ended = run(prompting, { type: 'hangup', now: T0 + 1000 });
    expect(sends(ended.effects)).toEqual([]);
    expect(logs(ended.effects)).toEqual([]);
    expect(ended.state.phase).toBe('idle');
  });

  it('gives up after the ring timeout: cancel, "no answer", a missed-call log', () => {
    const ringing = run(idle(), start(), mediaReady()).state;
    const early = run(ringing, { type: 'tick', now: T0 + RING_TIMEOUT_MS - 1 });
    expect(early.state.phase).toBe('outgoing');

    const timedOut = run(ringing, { type: 'tick', now: T0 + RING_TIMEOUT_MS });
    expect(timedOut.state).toMatchObject({ phase: 'ended', endReason: 'no-answer' });
    expect(sends(timedOut.effects)).toEqual([{ kind: 'cancel' }]);
    expect(logs(timedOut.effects)).toEqual([expect.objectContaining({ outcome: 'missed' })]);
  });

  it('a decline is logged as declined; busy and offline as missed', () => {
    const ringing = run(idle(), start(), mediaReady()).state;

    const declined = run(ringing, signal({ kind: 'decline' }));
    expect(declined.state.endReason).toBe('declined');
    expect(logs(declined.effects)).toEqual([expect.objectContaining({ outcome: 'declined' })]);

    const busy = run(ringing, signal({ kind: 'busy' }));
    expect(busy.state.endReason).toBe('busy');
    expect(logs(busy.effects)).toEqual([expect.objectContaining({ outcome: 'missed' })]);

    const offline = run(ringing, signal({ kind: 'unavailable', reason: 'offline' }));
    expect(offline.state.endReason).toBe('unavailable-offline');
    expect(logs(offline.effects)).toEqual([expect.objectContaining({ outcome: 'missed' })]);
  });

  it('blocked and rate-limited invites end the call and write no log line', () => {
    const ringing = run(idle(), start(), mediaReady()).state;
    for (const reason of ['blocked', 'rate_limited'] as const) {
      const ended = run(ringing, signal({ kind: 'unavailable', reason }));
      expect(ended.state.phase).toBe('ended');
      expect(logs(ended.effects)).toEqual([]);
    }
  });

  it('a refused microphone ends the call before anyone is rung, with an instruction that lingers', () => {
    const ended = run(idle(), start(), { type: 'media-failed', reason: 'denied', now: T0 });
    expect(ended.state).toMatchObject({ phase: 'ended', endReason: 'media-denied' });
    expect(ended.state.deadlineMs).toBe(T0 + PROBLEM_LINGER_MS);
    expect(sends(ended.effects)).toEqual([]);
    expect(logs(ended.effects)).toEqual([]);
  });

  it('a video call on a machine with no camera carries on as voice and says so', () => {
    const ready = run(idle(), start('video'), mediaReady(false)).state;
    expect(ready).toMatchObject({ cameraOn: false, cameraUnavailable: true });
    // The toggle is inert, rather than turning on a camera that does not exist.
    const toggled = run(ready, { type: 'toggle-camera' });
    expect(toggled.state.cameraOn).toBe(false);
    expect(toggled.effects).toEqual([]);
  });

  it('will not start while another tab of the browser is in a call', () => {
    const blocked = run(idle(), start('voice', true));
    expect(blocked.state).toMatchObject({ phase: 'ended', endReason: 'other-tab' });
    expect(blocked.effects).not.toContainEqual({ type: 'acquire-media', video: false });
    expect(sends(blocked.effects)).toEqual([]);
    expect(logs(blocked.effects)).toEqual([]);
  });

  it('ignores signals for any other call', () => {
    const ringing = run(idle(), start(), mediaReady()).state;
    const stray = run(ringing, signal({ kind: 'decline' }, T0, PEER, 'some-other-call'));
    expect(stray.state).toBe(ringing);
  });
});

describe('incoming call (the callee)', () => {
  const invite = (media: 'voice' | 'video' = 'voice', otherTabBusy = false): CallEvent =>
    signal({ kind: 'invite', media }, T0, PEER, CALL, otherTabBusy);

  it('rings: answers `ringing` at once, starts the ringtone, and does not take the tab lease yet', () => {
    const rung = run(idle(), invite('video'));
    expect(rung.state).toMatchObject({
      phase: 'incoming',
      media: 'video',
      peerUserId: PEER,
      direction: 'incoming',
    });
    expect(sends(rung.effects)).toEqual([{ kind: 'ringing' }]);
    expect(rung.effects).toContainEqual({ type: 'ring', mode: 'incoming' });
    expect(rung.effects).not.toContainEqual({ type: 'lease', action: 'acquire' });
  });

  it('accepting opens the devices first, then answers, then negotiates as the callee', () => {
    const rung = run(idle(), invite('video')).state;
    const accepting = run(rung, { type: 'accept', now: T0 + 1000 });
    expect(accepting.state).toMatchObject({ accepting: true, acquiringMedia: true, deadlineMs: null });
    expect(accepting.effects).toEqual([
      { type: 'ring', mode: 'stop' },
      { type: 'acquire-media', video: true },
    ]);
    expect(sends(accepting.effects)).toEqual([]);

    const ready = run(accepting.state, mediaReady(true, T0 + 2000));
    expect(ready.state.phase).toBe('connecting');
    expect(sends(ready.effects)).toEqual([{ kind: 'accept' }]);
    expect(ready.effects).toContainEqual({ type: 'negotiate', role: 'callee' });
    expect(ready.effects).toContainEqual({ type: 'lease', action: 'acquire' });
  });

  it('accepting twice (a double click) opens the devices once', () => {
    const rung = run(idle(), invite()).state;
    const twice = run(rung, { type: 'accept', now: T0 }, { type: 'accept', now: T0 });
    expect(twice.effects.filter((e) => e.type === 'acquire-media')).toHaveLength(1);
  });

  it('declining says so and writes no log (only the caller logs)', () => {
    const rung = run(idle(), invite()).state;
    const declined = run(rung, { type: 'decline', now: T0 + 1000 });
    expect(sends(declined.effects)).toEqual([{ kind: 'decline' }]);
    expect(logs(declined.effects)).toEqual([]);
    expect(declined.state.phase).toBe('idle');
  });

  it('a callee who cannot open the devices tells the caller no, so it does not ring out', () => {
    const accepting = run(idle(), invite(), { type: 'accept', now: T0 }).state;
    const failed = run(accepting, { type: 'media-failed', reason: 'denied', now: T0 + 500 });
    expect(sends(failed.effects)).toEqual([{ kind: 'decline' }]);
    expect(failed.state.endReason).toBe('media-denied');
  });

  it('the caller cancelling ends the ring as a missed call', () => {
    const rung = run(idle(), invite()).state;
    const missed = run(rung, signal({ kind: 'cancel' }, T0 + 4000));
    expect(missed.state).toMatchObject({ phase: 'ended', endReason: 'missed' });
    expect(missed.effects).toContainEqual({ type: 'ring', mode: 'stop' });
  });

  it('stops ringing by itself after the ring timeout', () => {
    const rung = run(idle(), invite()).state;
    const out = run(rung, { type: 'tick', now: T0 + RING_TIMEOUT_MS });
    expect(out.state).toMatchObject({ phase: 'ended', endReason: 'missed' });
  });

  it('first answer wins: this tab stops ringing, quietly, when the other tab answered', () => {
    const rung = run(idle(), invite()).state;
    const elsewhere = run(rung, signal({ kind: 'accept' }, T0 + 1000, ME));
    expect(elsewhere.state.phase).toBe('idle');
    expect(sends(elsewhere.effects)).toEqual([]);
    expect(elsewhere.effects).toContainEqual({ type: 'ring', mode: 'stop' });

    const declinedElsewhere = run(rung, signal({ kind: 'decline' }, T0 + 1000, ME));
    expect(declinedElsewhere.state.phase).toBe('idle');
  });

  describe("BUG-008: the server says this device's own answer lost", () => {
    const answered = signal({ kind: 'answered' }, T0 + 1500, ME);

    it('a device that was only ringing leaves quietly, like any answer elsewhere', () => {
      const rung = run(idle(), invite()).state;
      const out = run(rung, answered);
      expect(out.state.phase).toBe('idle');
      expect(sends(out.effects)).toEqual([]);
      expect(out.effects).toContainEqual({ type: 'ring', mode: 'stop' });
    });

    it('a device that pressed Accept is told so, in words, and never sits in connecting', () => {
      const accepting = run(idle(), invite(), { type: 'accept', now: T0 }).state;
      const out = run(accepting, answered);
      expect(out.state).toMatchObject({ phase: 'ended', endReason: 'already-answered' });
      // Nothing is sent: a decline here would end the call the other device answered.
      expect(sends(out.effects)).toEqual([]);
      expect(out.effects).toContainEqual({ type: 'close-peer' });
      expect(out.effects).toContainEqual({ type: 'lease', action: 'release' });
    });

    it('a device whose accept was already sent ends the same way, instead of failing 30 s later', () => {
      const connecting = run(idle(), invite(), { type: 'accept', now: T0 }, mediaReady()).state;
      expect(connecting.phase).toBe('connecting');
      const out = run(connecting, answered);
      expect(out.state).toMatchObject({ phase: 'ended', endReason: 'already-answered' });
      expect(sends(out.effects)).toEqual([]);
      expect(logs(out.effects)).toEqual([]);
    });

    it('never ends a call that is already connected', () => {
      const connected = run(idle(), invite(), { type: 'accept', now: T0 }, mediaReady(), {
        type: 'peer-state',
        state: 'connected',
        now: T0 + 1000,
      }).state;
      expect(run(connected, answered).state).toBe(connected);
    });

    it('is not ours when it names another call', () => {
      const rung = run(idle(), invite()).state;
      expect(run(rung, signal({ kind: 'answered' }, T0, ME, 'some-other-call')).state).toBe(rung);
    });

    it('the caller ignores it: it is only ever sent to an answerer', () => {
      const ringing = run(idle(PEER), start(), mediaReady()).state;
      expect(run(ringing, signal({ kind: 'answered' }, T0, PEER)).state).toBe(ringing);
    });

    it('a signal kind this client does not know is ignored, not thrown on', () => {
      const rung = run(idle(), invite()).state;
      const future = signal({ kind: 'from-the-future' } as unknown as CallSignalDto);
      expect(run(rung, future).state).toBe(rung);
    });
  });

  it('does not stop for its own accept echoing back while it is itself accepting', () => {
    const accepting = run(idle(), invite(), { type: 'accept', now: T0 }).state;
    const echo = run(accepting, signal({ kind: 'accept' }, T0 + 10, ME));
    expect(echo.state).toBe(accepting);
  });

  it('stays silent when another tab of this browser is already in a call — that tab answers busy', () => {
    const silent = run(idle(), invite('voice', true));
    expect(silent.state.phase).toBe('idle');
    expect(silent.effects).toEqual([]);
  });

  it('answers `busy` to a second call while in one, and leaves the current call alone', () => {
    const connected = run(idle(), invite(), { type: 'accept', now: T0 }, mediaReady(), {
      type: 'peer-state',
      state: 'connected',
      now: T0,
    }).state;
    const second = run(connected, signal({ kind: 'invite', media: 'voice' }, T0 + 5, 'user-c', 'call-2'));
    expect(second.state).toBe(connected);
    expect(second.effects).toEqual([
      { type: 'send', conversationId: CONV, callId: 'call-2', signal: { kind: 'busy' } },
    ]);
  });

  it('a repeated invite for the call already ringing is not a second call', () => {
    const rung = run(idle(), invite()).state;
    const again = run(rung, invite());
    expect(again.state).toBe(rung);
    expect(again.effects).toEqual([]);
  });

  it('routes offer, answer and candidates to the peer connection only once the call is on', () => {
    const rung = run(idle(), invite()).state;
    expect(run(rung, signal({ kind: 'offer', sdp: 'x' })).effects).toEqual([]);

    const connecting = run(rung, { type: 'accept', now: T0 }, mediaReady()).state;
    const offer = run(connecting, signal({ kind: 'offer', sdp: 'x' }));
    expect(offer.effects).toEqual([{ type: 'pc-signal', signal: { kind: 'offer', sdp: 'x' } }]);
  });
});

describe('both people call at once', () => {
  const cross = (self: string, peer: string) => {
    const mine = start('voice', false, T0, peer);
    const theirs: CallEvent = {
      type: 'signal',
      fromUserId: peer,
      conversationId: CONV,
      callId: 'their-call',
      signal: { kind: 'invite', media: 'voice' },
      now: T0 + 10,
      otherTabBusy: false,
    };
    return run(createCallState(self), mine, mediaReady(), theirs);
  };

  it('the lower user id keeps its own call and ignores the other invite', () => {
    const winner = cross('user-a', 'user-b');
    expect(winner.state).toMatchObject({ phase: 'outgoing', callId: CALL, direction: 'outgoing' });
    expect(sends(winner.effects)).toEqual([{ kind: 'invite', media: 'voice' }]); // its own, and no `busy`
  });

  it('the higher one drops its call and answers the other — one call, not two busies', () => {
    const loser = cross('user-b', 'user-a');
    expect(loser.state).toMatchObject({ phase: 'incoming', callId: 'their-call', accepting: true });
    expect(logs(loser.effects)).toEqual([]);
    expect(loser.effects).toContainEqual({ type: 'acquire-media', video: false });
    expect(sends(loser.effects)).not.toContainEqual({ kind: 'busy' });
  });
});

describe('a call in progress', () => {
  const connected = () =>
    run(idle(), start(), mediaReady(), signal({ kind: 'accept' }), {
      type: 'peer-state',
      state: 'connected',
      now: T0,
    }).state;

  it('a dropped connection becomes "reconnecting", recovers on its own, and times out', () => {
    const live = connected();
    const dropped = run(live, { type: 'peer-state', state: 'disconnected', now: T0 + 10_000 });
    expect(dropped.state).toMatchObject({ phase: 'reconnecting', connectedAtMs: T0 });
    expect(dropped.state.deadlineMs).toBe(T0 + 10_000 + RECONNECT_GRACE_MS);

    const back = run(dropped.state, { type: 'peer-state', state: 'connected', now: T0 + 12_000 });
    expect(back.state).toMatchObject({ phase: 'connected', connectedAtMs: T0, deadlineMs: null });

    const gaveUp = run(dropped.state, { type: 'tick', now: T0 + 10_000 + RECONNECT_GRACE_MS });
    expect(gaveUp.state).toMatchObject({ phase: 'ended', endReason: 'connection-failed' });
    expect(sends(gaveUp.effects)).toEqual([{ kind: 'hangup' }]);
    // It had connected, so the caller's log says completed, with the length it did talk for.
    expect(logs(gaveUp.effects)).toEqual([expect.objectContaining({ outcome: 'completed' })]);
  });

  it('a failed connection ends the call', () => {
    const failed = run(connected(), { type: 'peer-state', state: 'failed', now: T0 + 3000 });
    expect(failed.state).toMatchObject({ phase: 'ended', endReason: 'connection-failed' });
  });

  it('never connecting within the timeout ends the call as missed', () => {
    const connecting = run(idle(), start(), mediaReady(), signal({ kind: 'accept' }, T0)).state;
    const out = run(connecting, { type: 'tick', now: T0 + CONNECT_TIMEOUT_MS });
    expect(out.state.endReason).toBe('connection-failed');
    expect(logs(out.effects)).toEqual([expect.objectContaining({ outcome: 'missed' })]);
  });

  it('mute and camera toggle the tracks and flip back', () => {
    const live = run(idle(), start('video'), mediaReady(true), signal({ kind: 'accept' })).state;
    const muted = run(live, { type: 'toggle-mic' });
    expect(muted.state.micMuted).toBe(true);
    expect(muted.effects).toEqual([{ type: 'set-mic', enabled: false }]);
    expect(run(muted.state, { type: 'toggle-mic' }).effects).toEqual([{ type: 'set-mic', enabled: true }]);

    const cameraOff = run(live, { type: 'toggle-camera' });
    expect(cameraOff.state.cameraOn).toBe(false);
    expect(cameraOff.effects).toEqual([{ type: 'set-camera', enabled: false }]);
  });

  it('a voice call has no camera to toggle', () => {
    const live = run(idle(), start('voice'), mediaReady(), signal({ kind: 'accept' })).state;
    expect(run(live, { type: 'toggle-camera' }).effects).toEqual([]);
  });

  it('the ended screen lingers, then the tab is idle again; dismiss does it at once', () => {
    const ended = run(
      idle(),
      start(),
      mediaReady(),
      signal({ kind: 'accept' }),
      { type: 'peer-state', state: 'connected', now: T0 },
      signal({ kind: 'hangup' }, T0 + 1000),
    ).state;
    expect(ended.phase).toBe('ended');
    expect(ended.deadlineMs).toBe(T0 + 1000 + ENDED_LINGER_MS);
    expect(run(ended, { type: 'tick', now: T0 + 1000 + ENDED_LINGER_MS - 1 }).state.phase).toBe('ended');
    expect(run(ended, { type: 'tick', now: T0 + 1000 + ENDED_LINGER_MS }).state.phase).toBe('idle');
    expect(run(ended, { type: 'dismiss' }).state.phase).toBe('idle');
  });

  it('a new call can start over an ended screen', () => {
    const ended = run(idle(), start(), { type: 'media-failed', reason: 'missing', now: T0 }).state;
    expect(run(ended, start('voice', false, T0 + 100)).state.phase).toBe('outgoing');
  });

  it('cannot start a second call while one is live', () => {
    const live = run(idle(), start(), mediaReady()).state;
    const second: CallEvent = {
      type: 'start',
      callId: 'call-2',
      conversationId: 'convo-2',
      peerUserId: 'user-c',
      media: 'voice',
      now: T0 + 1,
      otherTabBusy: false,
    };
    expect(run(live, second).state).toBe(live);
  });
});
