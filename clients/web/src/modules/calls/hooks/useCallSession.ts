import { useEffect } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { onChatFrame, sendChatFrame } from '@web/modules/chat/hooks/useChatSocket';
import { isCallFrame } from '@web/modules/calls/model/call-frames';
import { createCallController } from '@web/modules/calls/services/call-controller';
import type { CallController } from '@web/modules/calls/services/call-controller';
import { browserStorage, createLeaseStore } from '@web/modules/calls/services/lease-store';
import { createCallsService } from '@web/modules/calls/services';
import { createBrowserPeerConnection, getBrowserUserMedia } from '@web/modules/calls/services/rtc';
import { createRingtone } from '@web/modules/calls/services/ringtone';
import { FALLBACK_ICE_SERVERS } from '@web/modules/calls/model/ice-servers';
import { useCallStore } from '@web/stores/callStore';

/**
 * The one live controller of this tab, held at module scope for the reason
 * `sendChatFrame`'s socket is: it is not React state, and a button anywhere in
 * the app must be able to start a call without a provider in between.
 * `null` when signed out.
 */
let activeController: CallController | null = null;

export function getCallController(): CallController | null {
  return activeController;
}

/** A tab id for the cross-tab lease; random per tab load, never stored. */
const newTabId = (): string => globalThis.crypto.randomUUID();

/**
 * Brings calls up for the whole signed-in session (FR-14, D-153) — call it from
 * the component that lives as long as the shell does (`RootLayout`, next to
 * `useChatSocket`), never from a page: a call must survive navigating from the
 * thread to Contacts, and the incoming-call screen must exist on every route.
 *
 * What it wires, and nothing else: the socket's `call` frames in, the
 * controller's frames out over the same socket, the browser's WebRTC and media,
 * the snapshot into `callStore`, "the tab is closing" into a hang-up, and the
 * first user gesture into unlocking the ringtone.
 */
export function useCallSession(): void {
  const auth = useAuthContext();
  const myUserId = auth.status === 'signedIn' ? auth.user.id : null;

  useEffect(() => {
    if (myUserId === null) return;

    const calls = createCallsService();
    const ringtone = createRingtone();

    const controller = createCallController({
      selfUserId: myUserId,
      tabId: newTabId(),
      now: () => Date.now(),
      newCallId: () => globalThis.crypto.randomUUID(),
      send: (frame) => sendChatFrame(frame),
      loadIceServers: async () => {
        const result = await calls.getIceServers();
        return result.ok ? result.value.iceServers : FALLBACK_ICE_SERVERS;
      },
      logCall: (request, options) => calls.logCall(request, options),
      createPeerConnection: createBrowserPeerConnection,
      getUserMedia: getBrowserUserMedia,
      lease: createLeaseStore(browserStorage()),
      ringtone,
      onChange: (snapshot) => useCallStore.getState().publish(snapshot),
    });
    activeController = controller;

    const stopFrames = onChatFrame((frame) => {
      if (isCallFrame(frame)) controller.handleFrame(frame);
    });

    // `pagehide` fires for a closing tab and for a navigation away; `beforeunload` does not on mobile.
    const onPageHide = (): void => controller.closing();
    window.addEventListener('pagehide', onPageHide);

    // The first touch anywhere unlocks sound for a ringtone that arrives later.
    const unlock = (): void => ringtone.primeOnGesture();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);

    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      stopFrames();
      controller.dispose();
      if (activeController === controller) activeController = null;
    };
  }, [myUserId]);
}
