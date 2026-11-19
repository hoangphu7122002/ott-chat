import { describe, expect, it } from 'vitest';
import { createFakeNetwork, fakeMedia, memoryLease } from './fake-rtc';
import type { FakeTab } from './fake-rtc';

/**
 * The controller against a fake `RTCPeerConnection` and an in-memory socket
 * (FR-14, D-153). The state machine's rules are `call-machine.test.ts`'s; this is
 * the half it cannot see: that the effects it asks for are really performed, in
 * order, and that a late promise cannot touch a call that has already ended.
 */

const CONV = 'convo-1';
let clock = 1_000_000;
const now = (): number => clock;

const setup = (options: { leaseForCallee?: ReturnType<typeof memoryLease> } = {}) => {
  clock = 1_000_000;
  const network = createFakeNetwork(['an', 'binh'], now);
  const an = network.tab('an');
  const binh = network.tab(
    'binh',
    options.leaseForCallee === undefined ? {} : { lease: options.leaseForCallee },
  );
  return { network, an, binh };
};

const phase = (tab: FakeTab): string => tab.controller.snapshot().state.phase;

/** An answered call, both sides negotiated, nobody connected yet. */
async function answered(media: 'voice' | 'video' = 'voice') {
  const world = setup();
  world.an.controller.start(CONV, 'binh', media);
  await world.network.settle();
  world.binh.controller.accept();
  await world.network.settle();
  return world;
}

describe('a whole call between two controllers', () => {
  it('rings → accept → offer/answer → connected → hang up, and the caller logs it once', async () => {
    const { network, an, binh } = setup();

    an.controller.start(CONV, 'binh', 'video');
    await network.settle();

    // The callee sees it ring, and it is a video call.
    expect(binh.controller.snapshot().state).toMatchObject({
      phase: 'incoming',
      media: 'video',
      peerUserId: 'an',
    });
    expect(binh.ringtone.events).toContain('start:incoming');
    // …and the caller was told so.
    expect(an.controller.snapshot().state.peerRinging).toBe(true);

    binh.controller.accept();
    await network.settle();

    expect(phase(an)).toBe('connecting');
    expect(phase(binh)).toBe('connecting');
    const [pcAn] = an.peers;
    const [pcBinh] = binh.peers;
    expect(pcAn?.localDescription?.type).toBe('offer');
    expect(pcAn?.remoteDescription?.type).toBe('answer');
    expect(pcBinh?.remoteDescription?.type).toBe('offer');
    expect(pcBinh?.localDescription?.type).toBe('answer');
    // Each side added its audio and its video to the connection.
    expect(pcAn?.tracks.map((t) => t.kind).sort()).toEqual(['audio', 'video']);
    expect(binh.ringtone.events.at(-1)).toBe('stop');

    // The network connects.
    clock += 2000;
    pcAn?.setState('connected');
    pcBinh?.setState('connected');
    expect(phase(an)).toBe('connected');
    expect(phase(binh)).toBe('connected');

    clock += 192_000;
    an.controller.hangup();
    await network.settle();

    // The caller is back to idle at once, the callee reads "Call ended".
    expect(phase(an)).toBe('idle');
    expect(binh.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: 'remote-hangup' });
    // Everything the call held is released on both sides.
    expect(pcAn?.closed).toBe(true);
    expect(pcBinh?.closed).toBe(true);
    expect(an.media[0]?.tracks.every((t) => t.stopped)).toBe(true);
    expect(binh.media[0]?.tracks.every((t) => t.stopped)).toBe(true);
    // One log, by the caller, and not by the callee.
    expect(an.logged).toHaveLength(1);
    expect(an.logged[0]?.request).toMatchObject({
      conversationId: CONV,
      media: 'video',
      outcome: 'completed',
      durationSec: 192,
    });
    expect(binh.logged).toHaveLength(0);
  });

  it('puts the signalling on the wire in the order that works, and never sends before the devices are open', async () => {
    const { network, an, binh } = setup();
    const gate = an.holdMedia();

    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();
    expect(an.sent).toEqual([]); // the permission prompt is open: nobody is ringing
    expect(binh.controller.snapshot().state.phase).toBe('idle');

    gate.release();
    await network.settle();
    binh.controller.accept();
    await network.settle();

    expect(an.sent.map((f) => f.signal.kind)).toEqual(['invite', 'offer']);
    expect(binh.sent.map((f) => f.signal.kind)).toEqual(['ringing', 'accept', 'answer']);
  });

  it("holds an offer and candidates that beat the callee's peer connection, and applies them in order", async () => {
    const { network, an, binh } = setup();
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    // The callee accepts, but its ICE-server request is slow: the caller's offer and
    // candidates reach it before it has a peer connection to give them to.
    const gate = binh.holdIceServers();
    binh.controller.accept();
    await network.settle();
    expect(binh.peers).toHaveLength(0);
    an.peers[0]?.emitCandidate({
      candidate: 'candidate:1 1 UDP 1 10.0.0.1 9 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    });
    await network.settle();

    gate.release();
    await network.settle();

    const pc = binh.peers[0];
    expect(pc?.remoteDescription?.type).toBe('offer');
    expect(pc?.addedCandidates).toEqual([
      expect.objectContaining({ candidate: expect.stringContaining('candidate:1') }),
    ]);
    expect(pc?.localDescription?.type).toBe('answer');
    expect(an.peers[0]?.remoteDescription?.type).toBe('answer');
  });

  it('relays the end-of-candidates marker as an empty candidate', async () => {
    const { network, an, binh } = await answered();
    an.peers[0]?.emitCandidate(null);
    await network.settle();
    expect(binh.peers[0]?.addedCandidates.at(-1)).toMatchObject({ candidate: '' });
  });

  it("plays the other side's stream when it arrives", async () => {
    const { an, binh } = await answered('video');
    const remote = fakeMedia({ audio: true, video: true }).stream;
    an.peers[0]?.emitRemoteStream(remote);
    expect(an.controller.snapshot().remoteStream).toBe(remote);
    expect(binh.controller.snapshot().remoteStream).toBeNull();
  });
});

describe('devices', () => {
  it('a refused microphone ends the call before anyone is rung', async () => {
    const { network, an, binh } = setup();
    an.failMedia('NotAllowedError');

    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    expect(an.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: 'media-denied' });
    expect(an.sent).toEqual([]);
    expect(binh.controller.snapshot().state.phase).toBe('idle');
    expect(an.logged).toEqual([]);
  });

  it('no microphone at all is its own message', async () => {
    const { network, an } = setup();
    an.failMedia('NotFoundError');
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();
    expect(an.controller.snapshot().state.endReason).toBe('media-missing');
  });

  it('a video call with a refused camera retries as voice, and says so', async () => {
    const { network, an, binh } = setup();
    an.failMedia('NotAllowedError', true);

    an.controller.start(CONV, 'binh', 'video');
    await network.settle();

    expect(an.controller.snapshot().state).toMatchObject({
      phase: 'outgoing',
      cameraUnavailable: true,
      cameraOn: false,
    });
    expect(an.media).toHaveLength(1);
    expect(an.media[0]?.tracks.map((t) => t.kind)).toEqual(['audio']);
    // The invite still says video: the other side decides for itself.
    expect(binh.controller.snapshot().state).toMatchObject({ phase: 'incoming', media: 'video' });
  });

  it('a callee who refuses the microphone declines, so the caller does not ring out', async () => {
    const { network, an, binh } = setup();
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    binh.failMedia('NotAllowedError');
    binh.controller.accept();
    await network.settle();

    expect(binh.controller.snapshot().state.endReason).toBe('media-denied');
    expect(an.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: 'declined' });
    expect(an.logged[0]?.request).toMatchObject({ outcome: 'declined' });
  });

  it('hanging up while the permission prompt is open releases the devices when the prompt is answered', async () => {
    const { network, an } = setup();
    const gate = an.holdMedia();
    an.controller.start(CONV, 'binh', 'voice');
    an.controller.hangup();
    expect(phase(an)).toBe('idle');

    gate.release();
    await network.settle();

    // The late stream is stopped at once, and never reaches a call that no longer exists.
    expect(an.media[0]?.tracks.every((t) => t.stopped)).toBe(true);
    expect(phase(an)).toBe('idle');
    expect(an.peers).toHaveLength(0);
  });

  it.each([
    ['offline', 'unavailable-offline'],
    ['blocked', 'unavailable-blocked'],
  ] as const)(
    'an unavailable callee (%s) releases the camera, microphone and peer at once',
    async (reason, end) => {
      const { network, an } = setup();
      an.controller.start(CONV, 'binh', 'video');
      await network.settle();
      const callId = an.controller.snapshot().state.callId ?? '';
      expect(an.media[0]?.tracks.some((t) => t.stopped)).toBe(false);

      an.controller.handleFrame({
        type: 'call',
        conversationId: CONV,
        callId,
        fromUserId: 'binh',
        signal: { kind: 'unavailable', reason },
      });

      expect(an.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: end });
      expect(an.media[0]?.tracks.every((t) => t.stopped)).toBe(true);
      expect(an.controller.snapshot().localStream).toBeNull();
      // Offline is logged once, as missed; blocked is never logged.
      expect(an.logged.length).toBe(reason === 'offline' ? 1 : 0);
      if (reason === 'offline') expect(an.logged[0]?.request).toMatchObject({ outcome: 'missed' });
    },
  );

  it('mute and camera switch the real tracks', async () => {
    const { an } = await answered('video');
    const [tracks] = [an.media[0]?.tracks ?? []];
    an.controller.toggleMic();
    expect(tracks.find((t) => t.kind === 'audio')?.enabled).toBe(false);
    an.controller.toggleCamera();
    expect(tracks.find((t) => t.kind === 'video')?.enabled).toBe(false);
    an.controller.toggleMic();
    expect(tracks.find((t) => t.kind === 'audio')?.enabled).toBe(true);
  });
});

describe('endings', () => {
  it('the caller cancelling stops the callee ringing and logs a missed call', async () => {
    const { network, an, binh } = setup();
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    an.controller.hangup();
    await network.settle();

    expect(binh.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: 'missed' });
    expect(binh.ringtone.events.at(-1)).toBe('stop');
    expect(an.logged[0]?.request).toMatchObject({ outcome: 'missed', durationSec: 0 });
  });

  it("the callee declining ends the caller's ring and logs it declined", async () => {
    const { network, an, binh } = setup();
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    binh.controller.decline();
    await network.settle();

    expect(an.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: 'declined' });
    expect(an.logged[0]?.request).toMatchObject({ outcome: 'declined' });
    expect(binh.logged).toEqual([]);
  });

  it('nobody answering: both sides give up on the ring timeout, the caller logs a missed call', async () => {
    const { network, an, binh } = setup();
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    clock += 45_000;
    an.controller.tick();
    binh.controller.tick();
    await network.settle();

    expect(an.controller.snapshot().state.endReason).toBe('no-answer');
    expect(binh.controller.snapshot().state.endReason).toBe('missed');
    expect(an.logged).toHaveLength(1);
  });

  it('closing the tab is a hang-up, and the log is written so it can outlive the page', async () => {
    const { network, an, binh } = await answered();
    an.peers[0]?.setState('connected');
    binh.peers[0]?.setState('connected');
    clock += 30_000;

    an.controller.closing();
    await network.settle();

    expect(an.sent.at(-1)?.signal.kind).toBe('hangup');
    expect(binh.controller.snapshot().state.endReason).toBe('remote-hangup');
    expect(an.logged).toHaveLength(1);
    expect(an.logged[0]).toMatchObject({
      keepalive: true,
      request: { outcome: 'completed', durationSec: 30 },
    });
  });

  it('closing an idle tab does nothing', () => {
    const { an } = setup();
    an.controller.closing();
    expect(an.sent).toEqual([]);
  });

  it('a lost connection shows "reconnecting", and ends the call after the grace period', async () => {
    const { network, an, binh } = await answered();
    an.peers[0]?.setState('connected');
    binh.peers[0]?.setState('connected');

    an.peers[0]?.setState('disconnected');
    expect(phase(an)).toBe('reconnecting');

    an.peers[0]?.setState('connected');
    expect(phase(an)).toBe('connected');

    an.peers[0]?.setState('disconnected');
    clock += 15_000;
    an.controller.tick();
    await network.settle();
    expect(an.controller.snapshot().state.endReason).toBe('connection-failed');
    expect(binh.controller.snapshot().state.endReason).toBe('remote-hangup');
  });
});

describe('more than one call, more than one tab', () => {
  it('a second caller gets "busy" while the callee is in a call', async () => {
    const world = await answered();
    world.an.peers[0]?.setState('connected');
    world.binh.peers[0]?.setState('connected');

    const carol = world.network.tab('an'); // a second tab of the caller's account stands in for "someone else calling"
    carol.controller.start('convo-2', 'binh', 'voice');
    await world.network.settle();

    // The call in progress is untouched.
    expect(phase(world.binh)).toBe('connected');
    expect(carol.controller.snapshot().state.endReason).toBe('busy');
  });

  it('two tabs of the callee both ring; the first to answer wins and the other stops ringing', async () => {
    const { network, an, binh } = setup();
    const binh2 = network.tab('binh');
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();
    expect(phase(binh)).toBe('incoming');
    expect(phase(binh2)).toBe('incoming');

    binh2.controller.accept();
    await network.settle();

    expect(phase(binh2)).toBe('connecting');
    expect(phase(binh)).toBe('idle');
    expect(binh.ringtone.events.at(-1)).toBe('stop');
    expect(binh.peers).toHaveLength(0);
  });

  it('BUG-008: two tabs accepting in the same moment — one answer reaches the caller, the other tab is told and never fails to connect', async () => {
    const { network, an, binh } = setup();
    const binh2 = network.tab('binh');
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    // Both press Accept before either one's echo arrives.
    binh.controller.accept();
    binh2.controller.accept();
    await network.settle();

    const loser = [binh, binh2].find((tab) => phase(tab) !== 'connecting');
    const winner = [binh, binh2].find((tab) => phase(tab) === 'connecting');
    expect(winner).toBeDefined();
    expect(loser?.controller.snapshot().state).toMatchObject({
      phase: 'ended',
      endReason: 'already-answered',
    });
    // The caller heard exactly one accept and negotiated once.
    expect(phase(an)).toBe('connecting');
    expect(an.peers).toHaveLength(1);
    // The loser released everything it had opened, and did not hang up on the caller.
    expect(loser?.peers.every((pc) => pc.closed)).toBe(true);
    expect(loser?.media.every((m) => m.tracks.every((t) => t.stopped))).toBe(true);
    expect(loser?.sent.some((f) => f.signal.kind === 'hangup' || f.signal.kind === 'decline')).toBe(false);

    // …and the call the winner answered goes on to connect.
    clock += 1000;
    an.peers[0]?.setState('connected');
    winner?.peers[0]?.setState('connected');
    expect(phase(an)).toBe('connected');
    expect(phase(winner as FakeTab)).toBe('connected');
  });

  it('a tab refuses to place a call while another tab of the same browser is in one', async () => {
    const lease = memoryLease();
    clock = 1_000_000;
    const network = createFakeNetwork(['an', 'binh'], now);
    const tabOne = network.tab('an', { lease });
    const tabTwo = network.tab('an', { lease });
    const binh = network.tab('binh');

    tabOne.controller.start(CONV, 'binh', 'voice');
    await network.settle();
    tabTwo.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    expect(tabTwo.controller.snapshot().state).toMatchObject({ phase: 'ended', endReason: 'other-tab' });
    expect(tabTwo.sent).toEqual([]);
    // Only the one call ever reached the callee.
    expect(binh.sent.filter((f) => f.signal.kind === 'ringing')).toHaveLength(1);
  });

  it('an idle tab stays silent while a sibling tab is in a call; the busy tab answers', async () => {
    const lease = memoryLease();
    clock = 1_000_000;
    const network = createFakeNetwork(['an', 'binh'], now);
    const an = network.tab('an');
    const busyTab = network.tab('binh', { lease });
    const idleTab = network.tab('binh', { lease });

    // `busyTab` is in a call (it holds the lease); `idleTab` is the same browser's other tab.
    busyTab.controller.start('convo-9', 'an', 'voice');
    await network.settle();
    an.controller.start(CONV, 'binh', 'voice');
    await network.settle();

    expect(phase(idleTab)).toBe('idle');
    expect(idleTab.ringtone.events).toEqual([]);
  });

  it('sign-out or unmount releases everything without signalling anyone', async () => {
    const { network, an, binh } = await answered();
    an.controller.dispose();
    expect(an.peers[0]?.closed).toBe(true);
    expect(an.sent.at(-1)?.signal.kind).not.toBe('hangup');
    expect(phase(an)).toBe('idle');
    await network.settle();
    expect(phase(binh)).toBe('connecting'); // the other side finds out from its connection state / timeout
  });
});
