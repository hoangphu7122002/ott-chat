import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@web/shared/i18n';
import { createNativeQrDetector, decodeQrFromPixels } from './decodeQr';

export interface QrScannerProps {
  /** Called once, with the text of the first QR code seen. The camera is already stopped. */
  readonly onResult: (text: string) => void;
}

type Status = 'starting' | 'scanning' | 'denied' | 'unavailable';

/** Frames are read this often; a person holding a phone steady does not need more, and the CPU does not melt. */
const SCAN_INTERVAL_MS = 250;
/** A frame is shrunk to this width before jsQR reads it: QR codes survive it, and it is several times cheaper. */
const MAX_FRAME_WIDTH = 640;

/**
 * The camera, and a loop that reads QR codes out of it (F1, FR-1.17, D-175).
 * Its own chunk, loaded when a person asks to scan, so neither the camera code
 * nor jsQR is in the main bundle.
 *
 * Works in a browser and in the Android WebView alike (`getUserMedia`; the app
 * already declares the camera permission for calls). It asks for the rear camera
 * and falls back to whatever there is. Both failures a person can fix are said in
 * words: a blocked camera, and no camera at all.
 *
 * The stream is stopped on unmount, on the first result and on any error. A
 * result is reported once.
 */
export function QrScanner({ onResult }: QrScannerProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>('starting');
  // Held in a ref so a parent re-rendering with a new callback does not restart the camera.
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const run = async () => {
      const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
      if (media === undefined || typeof media.getUserMedia !== 'function') {
        setStatus('unavailable');
        return;
      }
      try {
        stream = await media
          .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
          .catch((error: unknown) => {
            // A camera the page may not use is a different answer from a phone with no camera.
            if (error instanceof DOMException && error.name === 'OverconstrainedError') {
              return media.getUserMedia({ video: true, audio: false });
            }
            throw error;
          });
      } catch (error) {
        setStatus(error instanceof DOMException && error.name === 'NotFoundError' ? 'unavailable' : 'denied');
        return;
      }
      if (stopped) {
        stop();
        return;
      }

      const video = videoRef.current;
      if (video === null) {
        stop();
        return;
      }
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setStatus('scanning');

      const detector = await createNativeQrDetector();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });

      const tick = async () => {
        if (stopped) return;
        let text: string | null = null;
        try {
          if (video.readyState >= 2 && video.videoWidth > 0) {
            if (detector !== null) {
              const found = await detector.detect(video);
              text = found[0]?.rawValue ?? null;
            } else if (context !== null) {
              const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth);
              canvas.width = Math.round(video.videoWidth * scale);
              canvas.height = Math.round(video.videoHeight * scale);
              context.drawImage(video, 0, 0, canvas.width, canvas.height);
              const frame = context.getImageData(0, 0, canvas.width, canvas.height);
              text = await decodeQrFromPixels(frame);
            }
          }
        } catch {
          // One unreadable frame is not an error: the next one may be fine.
        }
        if (stopped) return;
        if (text !== null) {
          stop();
          onResultRef.current(text);
          return;
        }
        timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
      };
      void tick();
    };

    void run();
    return stop;
  }, []);

  if (status === 'denied' || status === 'unavailable') {
    return (
      <p role="alert" className="rounded-field bg-surface-hover px-3 py-2 text-sm text-text-secondary">
        {t(status === 'denied' ? 'qr.scan.denied' : 'qr.scan.unavailable')}
      </p>
    );
  }

  return (
    <div className="relative mx-auto aspect-square w-full max-w-xs overflow-hidden rounded-panel bg-black">
      <video
        ref={videoRef}
        muted
        playsInline
        aria-label={t('qr.scan.viewfinder')}
        className="size-full object-cover"
      />
      {status === 'starting' && (
        <p
          role="status"
          className="absolute inset-0 flex items-center justify-center bg-black/60 px-4 text-center text-sm text-white"
        >
          {t('qr.scan.starting')}
        </p>
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-6 rounded-panel border-2 border-white/80"
      />
    </div>
  );
}
