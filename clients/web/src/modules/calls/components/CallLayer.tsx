import { getCallController } from '@web/modules/calls/hooks/useCallSession';
import { useCallStore } from '@web/stores/callStore';
import { CallScreen } from './CallScreen';
import { IncomingCallDialog } from './IncomingCallDialog';

/**
 * Where a call is drawn (FR-14.1): the incoming-call dialog while it rings, the
 * in-call screen from the moment the person answers or dials until it has been
 * read as ended. Mounted once by `RootLayout`, beside the shell, so it exists on
 * every route — a call must not vanish because the person opened Contacts.
 *
 * Renders nothing at all while idle: no dialog element, no live region, nothing
 * for a screen reader to find.
 */
export function CallLayer() {
  const { state, localStream, remoteStream, soundBlocked } = useCallStore((s) => s.snapshot);

  if (state.phase === 'idle') return null;

  if (state.phase === 'incoming' && !state.accepting) {
    return (
      <IncomingCallDialog
        key={state.callId ?? 'incoming'}
        state={state}
        soundBlocked={soundBlocked}
        onEnableSound={() => getCallController()?.retryRing()}
      />
    );
  }

  return (
    <CallScreen
      key={state.callId ?? 'call'}
      state={state}
      localStream={localStream}
      remoteStream={remoteStream}
    />
  );
}
