import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { nextUnplayedFromSameSender } from '@web/modules/chat/model/voice-playback';
import type { ChatService } from '@web/modules/chat/services';
import type { VoiceTrack } from './voicePlayer';

export interface VoiceTrackDeps {
  readonly chatService: Pick<ChatService, 'getMediaViewUrl'>;
  /** "Voice message", already in the reader's language. */
  readonly title: string;
  /** The thread as it is *now* (read when a track ends, never captured), in order. */
  readonly getMessages: (conversationId: string) => readonly ChatMessage[];
  readonly getPlayed: () => ReadonlySet<string>;
}

/**
 * A voice message as the player sees it. `url` is `null` unless the bubble has
 * already resolved it (then a tap plays inside its own gesture); a track built
 * for the autoplay chain asks for its URL when its turn comes.
 *
 * `next` is read when this one ends, so it sees messages that arrived and
 * messages played since — the chain stops at anything but the very next unplayed
 * voice message from the same sender (`nextUnplayedFromSameSender`).
 */
export function buildVoiceTrack(message: SentMessage, url: string | null, deps: VoiceTrackDeps): VoiceTrack {
  const media = message.media;
  const key = media?.key ?? '';
  return {
    id: message.id,
    durationMs: media?.durationMs ?? 0,
    title: deps.title,
    ...(message.senderDisplayName === null ? {} : { artist: message.senderDisplayName }),
    url,
    getUrl: async () => {
      const result = await deps.chatService.getMediaViewUrl(message.conversationId, key);
      return result.ok ? result.value.url : null;
    },
    next: () => {
      const following = nextUnplayedFromSameSender(
        deps.getMessages(message.conversationId),
        message.id,
        deps.getPlayed(),
      );
      return following === null ? null : buildVoiceTrack(following, null, deps);
    },
  };
}
