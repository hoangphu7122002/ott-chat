/**
 * Reading a QR code out of camera pixels (F1, FR-1.17, D-175).
 *
 * Two readers, one answer:
 *
 * - **`BarcodeDetector`**, where the browser has it (Chrome, Android WebView, Edge):
 *   native, fast, no code to download.
 * - **jsQR**, everywhere else — Safari on iPhone has no `BarcodeDetector` — as a
 *   chunk of its own, fetched the first time a scan actually needs it.
 *
 * Nothing here touches the camera or the DOM beyond reading pixels it is handed,
 * so the decoding is testable with a QR drawn in memory.
 */

/** RGBA pixels, as `CanvasRenderingContext2D#getImageData` returns them. */
export interface PixelFrame {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** The text of the first QR code in `frame`, or `null`. */
export async function decodeQrFromPixels(frame: PixelFrame): Promise<string | null> {
  const { default: jsQR } = await import('jsqr');
  const found = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
  return found === null || found.data.length === 0 ? null : found.data;
}

/** The slice of the platform's `BarcodeDetector` this uses. */
interface NativeDetector {
  detect(source: CanvasImageSource): Promise<readonly { readonly rawValue: string }[]>;
}

interface NativeDetectorConstructor {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

/** The browser's own detector when it reads QR codes, else `null`. */
export async function createNativeQrDetector(
  scope: { BarcodeDetector?: NativeDetectorConstructor } = globalThis as {
    BarcodeDetector?: NativeDetectorConstructor;
  },
): Promise<NativeDetector | null> {
  const Detector = scope.BarcodeDetector;
  if (Detector === undefined) return null;
  try {
    const formats = (await Detector.getSupportedFormats?.()) ?? ['qr_code'];
    return formats.includes('qr_code') ? new Detector({ formats: ['qr_code'] }) : null;
  } catch {
    return null;
  }
}
