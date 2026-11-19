import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MediaDto } from '@chat/contract/api/message';
import { isCallLive } from '@web/modules/calls/model/call-machine';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import type { AttachMediaDeps } from '@web/modules/chat/media/attachMedia';
import { uploadVoice } from '@web/modules/chat/media/attachVoice';
import { createBrowserVoiceCapture } from '@web/modules/chat/media/voiceCapture';
import type { VoiceCapture } from '@web/modules/chat/media/voiceCapture';
import { createVoiceRecorderController } from '@web/modules/chat/media/voiceRecorderController';
import type {
  VoiceRecorderController,
  VoiceRecorderSnapshot,
} from '@web/modules/chat/media/voiceRecorderController';
import { useCallStore } from '@web/stores/callStore';

export interface UseVoiceRecorderOptions {
  readonly conversationId: string;
  /** The recording is uploaded: send the message. Read when the upload starts, so it keeps its conversation. */
  readonly onDeliver: (media: MediaDto) => void;
  /** Tests inject a fake microphone. */
  readonly capture?: VoiceCapture;
  /** Tests inject a fake upload. */
  readonly uploadDeps?: AttachMediaDeps;
}

/**
 * One voice take for the composer: the controller (`media/voiceRecorderController`),
 * read as React state. The controller is created once per mount and is **not**
 * started here — `start()` is the first mic tap, called by whoever renders the
 * recorder — so nothing asks for the microphone until the person does.
 *
 * Leaving (unmount, or the conversation changing under the composer) disposes
 * it: the microphone and the audio context are released and a half-made take is
 * dropped. An upload already in flight finishes and is delivered to the
 * conversation it began in.
 *
 * The call state is read at tap time, not subscribed: a call owns the
 * microphone, so a tap during one is answered with a message instead of a
 * refusal from the browser.
 */
export function useVoiceRecorder(options: UseVoiceRecorderOptions): {
  readonly snapshot: VoiceRecorderSnapshot;
  readonly controller: VoiceRecorderController;
} {
  const chatService = useChatService();
  const latest = useRef({ options, chatService });
  latest.current = { options, chatService };

  const [controller] = useState(() =>
    createVoiceRecorderController({
      capture: options.capture ?? createBrowserVoiceCapture(),
      now: () => performance.now(),
      setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
      clearInterval: (handle) => globalThis.clearInterval(handle as number),
      isInCall: () => isCallLive(useCallStore.getState().snapshot.state),
      target: () => {
        // Captured per upload: a conversation switch afterwards cannot redirect it.
        const { options: current, chatService: service } = latest.current;
        return {
          upload: (blob, meta, onProgress) =>
            uploadVoice(service, current.conversationId, blob, meta, onProgress, current.uploadDeps),
          deliver: current.onDeliver,
        };
      },
      createObjectURL: (blob) => URL.createObjectURL(blob),
      revokeObjectURL: (url) => URL.revokeObjectURL(url),
    }),
  );

  useEffect(() => () => controller.dispose(), [controller]);

  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return { snapshot, controller };
}
