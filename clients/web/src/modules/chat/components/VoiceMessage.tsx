import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { playedStore } from '@web/modules/chat/media/playedStore';
import { buildVoiceTrack } from '@web/modules/chat/media/voiceTrack';
import type { VoiceTrack } from '@web/modules/chat/media/voicePlayer';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { showUnplayedDot } from '@web/modules/chat/model/voice-playback';
import { useI18n } from '@web/shared/i18n';
import { useMessagesStore } from '@web/stores/messagesStore';
import { VoicePlayer } from './VoicePlayer';

/** The server snapshot React asks for on hydration: nothing has been played. */
const NOTHING_PLAYED: ReadonlySet<string> = new Set();

/**
 * A voice message in the thread (FR-5.14, D-166), for `kind: 'audio'`:
 * `MessageAttachment` hands it the message and it draws the player.
 *
 * The view URL is requested when the bubble renders, like a photo's, so a tap can
 * start `play()` inside its own gesture (iOS refuses a `play()` that follows an
 * `await`). It is refreshed by the player when the audio element reports an
 * error — a signed URL lives two hours and a thread can stay open longer.
 *
 * A message still `sending` (or failed, awaiting Retry) has its waveform from
 * the request it carries but cannot be played: its audio is not in the store yet.
 * A retracted message never gets here — `MessageAttachment` hides the media.
 */
export function VoiceMessage({ message }: { readonly message: ChatMessage }) {
  const { t } = useI18n();
  const chatService = useChatService();
  const auth = useAuthContext();
  const selfId = auth.status === 'signedIn' ? auth.user.id : null;
  const [url, setUrl] = useState<string | null>(null);
  const played = useSyncExternalStore(playedStore.subscribe, playedStore.get, () => NOTHING_PLAYED);

  const media = message.media;
  const sent = message.status === 'sent';
  const conversationId = message.conversationId;
  const mediaKey = media?.key;

  useEffect(() => {
    setUrl(null);
    if (!sent || mediaKey === undefined) return;
    let cancelled = false;
    void chatService.getMediaViewUrl(conversationId, mediaKey).then((result) => {
      if (!cancelled && result.ok) setUrl(result.value.url);
    });
    return () => {
      cancelled = true;
    };
    // The key, not `media`: a reaction on the message rewrites it with a fresh object.
  }, [chatService, conversationId, mediaKey, sent]);

  const title = t('voice.title');
  const track = useMemo<VoiceTrack | null>(() => {
    if (message.status !== 'sent') return null;
    return buildVoiceTrack(message, url, {
      chatService,
      title,
      getMessages: (id) => useMessagesStore.getState().byConversation[id]?.messages ?? [],
      getPlayed: () => playedStore.get(),
    });
    // Rebuilt when the URL arrives or the message id/duration changes — not on every re-render.
  }, [chatService, title, url, message.status === 'sent' ? message.id : null, media?.durationMs, mediaKey]);

  if (media === undefined) return null;

  if (track === null) {
    // Sending/failed: the shape of the message, not playable. A stand-in track keeps the hooks in one place.
    return <PendingVoice message={message} />;
  }

  return (
    <VoicePlayer
      track={track}
      peaks={media.peaks}
      showUnplayedDot={showUnplayedDot(message, selfId, played)}
    />
  );
}

/** The waveform of a message that has not been stored yet: drawn, disabled, same size as the real one. */
function PendingVoice({ message }: { readonly message: ChatMessage }) {
  const { t } = useI18n();
  const media = message.media;
  const track = useMemo<VoiceTrack>(
    () => ({
      id: `pending:${message.clientMsgId}`,
      durationMs: media?.durationMs ?? 0,
      title: '',
      url: null,
      markPlayed: false,
      getUrl: () => Promise.resolve(null),
    }),
    [message.clientMsgId, media?.durationMs],
  );
  // A failed send says so beside the bubble, with Retry; the bubble itself must not claim to be "sending".
  const failed = message.status === 'sending' && message.failed !== undefined;
  return (
    <VoicePlayer
      track={track}
      peaks={media?.peaks}
      disabled
      {...(failed && { disabledLabel: t('voice.title') })}
    />
  );
}
