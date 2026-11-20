import { useCallback, useEffect, useRef, useState } from 'react';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { sendChatFrame } from '@web/modules/chat/hooks/useChatSocket';

/**
 * D-10: the client heartbeats every 60 seconds, and "online" is a heartbeat
 * within two minutes. FR-3.4 only asks for accuracy within 2 minutes, so a
 * faster beat buys nothing and costs a message per client per interval.
 */
const HEARTBEAT_MS = 60_000;

/**
 * The presence heartbeat (FR-3.4, D-10) — release #7, T5.
 *
 * **Pull is the base.** D-10, in its own words: push presence is N×M — every
 * status change notifies everyone who can see that user — and FR-3.4 only
 * asks for accuracy within two minutes. So this sends a beat and nothing
 * else; who is online is *read* on demand by `usePresenceOf` below.
 *
 * `PresenceFrame` *is* sent now, narrowly: D-181 (FR-3.10) amends D-10 so that a
 * friend's first connection and last disconnection are pushed to their online
 * friends. This beat is unchanged and is what keeps the 2-minute window true;
 * the frames are applied by `useFriendsOnlineFeed`, not here.
 *
 * It runs for the **whole signed-in session** (the shell mounts it), not only
 * on a conversation page: with presence on the friends screen, a person who is
 * reading their profile must not go offline after two minutes.
 *
 * The beat stops while the tab is hidden. A backgrounded tab is not a user
 * who is present, and a laptop asleep in a bag reporting "online" for hours
 * is exactly the inaccuracy the two-minute window is meant to bound.
 */
export function usePresenceHeartbeat(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;

    const beat = () => {
      if (document.visibilityState !== 'visible') return;
      // The frame's content is never parsed server-side — arriving at all,
      // from a registered connection, is the whole signal (`ws/handlers.ts`).
      // `sendChatFrame` is a no-op when nothing is connected, which is the
      // correct behaviour: no socket means nothing to be present on.
      sendChatFrame({ type: 'heartbeat' });
    };

    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    document.addEventListener('visibilitychange', beat);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [enabled]);
}

/**
 * Reads whether one user is online, on demand (D-10's "pull").
 *
 * Re-reads on the same cadence as the beat: a verdict that can be up to two
 * minutes stale by design does not need polling faster than the thing it
 * measures. The 2-minute window itself is computed **server-side**
 * (`application/read-presence.ts`) so no client duplicates "how recent counts
 * as online" — `PresenceDto.online` is a verdict, not a timestamp.
 */
export function usePresenceOf(userId: string | null): boolean | null {
  const chatService = useChatService();
  // `null` until the first read lands (and again whenever `userId` changes), so
  // a caller can draw nothing rather than a confident "offline" it has not
  // checked. A later *failed* read still leaves the last verdict standing.
  const [online, setOnline] = useState<boolean | null>(null);
  const cancelled = useRef(false);

  const read = useCallback(async () => {
    if (userId === null) return;
    const result = await chatService.getPresence(userId);
    if (cancelled.current) return;
    // A presence read that fails leaves the last verdict standing rather than
    // flipping someone offline because one request did not land.
    if (result.ok) setOnline(result.value.online);
  }, [chatService, userId]);

  useEffect(() => {
    cancelled.current = false;
    setOnline(null);
    void read();
    const timer = setInterval(() => void read(), HEARTBEAT_MS);
    return () => {
      cancelled.current = true;
      clearInterval(timer);
    };
  }, [read]);

  return online;
}
