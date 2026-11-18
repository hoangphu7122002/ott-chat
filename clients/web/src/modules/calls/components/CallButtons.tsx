import { isCallLive } from '@web/modules/calls/model/call-machine';
import { getCallController } from '@web/modules/calls/hooks/useCallSession';
import { useCallsAvailable } from '@web/modules/calls/hooks/useCallsAvailable';
import { useI18n } from '@web/shared/i18n';
import { useConnectionStore } from '@web/stores/connectionStore';
import { useCallStore } from '@web/stores/callStore';
import { PhoneIcon, VideoIcon } from './CallIcons';

/**
 * The voice and video buttons in a direct conversation's header (FR-14.1).
 *
 * Disabled — not hidden — while the socket is not open (signalling travels over
 * it, so a call started now would ring nobody for 45 seconds) and while this tab
 * is already in a call. `aria-disabled` rather than `disabled`, so the button
 * keeps focus and a screen reader can still read why through its title.
 *
 * **Not drawn at all while calls are off** (D-153, the kill switch): `useCallsAvailable` is `true` only
 * once the server's `GET /calls/status` has said so, so a switched-off environment, an older server and a
 * status still loading all show a header with no call buttons rather than ones that cannot work.
 *
 * Direct conversations only: the caller passes a `peerUserId` or does not render
 * this at all. No phone numbers anywhere — a call is to a person already in a
 * conversation with you.
 */
export function CallButtons({
  conversationId,
  peerUserId,
}: {
  readonly conversationId: string;
  readonly peerUserId: string;
}) {
  const { t } = useI18n();
  const socketOpen = useConnectionStore((state) => state.connection.socketOpen);
  const inCall = useCallStore((state) => isCallLive(state.snapshot.state));
  const available = useCallsAvailable();
  const blocked = !socketOpen || inCall;

  const place = (media: 'voice' | 'video') => () => {
    if (blocked) return;
    getCallController()?.start(conversationId, peerUserId, media);
  };

  if (!available) return null;

  const common =
    'tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover aria-disabled:opacity-40 aria-disabled:hover:bg-transparent';

  return (
    <>
      <button
        type="button"
        data-testid="call-voice"
        aria-disabled={blocked}
        aria-label={t('call.button.voice')}
        title={inCall ? t('call.button.inCall') : t('call.button.voice')}
        onClick={place('voice')}
        className={common}
      >
        <PhoneIcon />
      </button>
      <button
        type="button"
        data-testid="call-video"
        aria-disabled={blocked}
        aria-label={t('call.button.video')}
        title={inCall ? t('call.button.inCall') : t('call.button.video')}
        onClick={place('video')}
        className={common}
      >
        <VideoIcon />
      </button>
    </>
  );
}
