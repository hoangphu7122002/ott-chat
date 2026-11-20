import qrcode from 'qrcode-generator';
import { describe, expect, it } from 'vitest';
import { randomUrlToken } from '@ott/kernel';
import { buildInviteLink, parseInviteLink } from '@web/shared/model/invite-link';
import { createNativeQrDetector, decodeQrFromPixels } from './decodeQr';

/** Draws `text` as a QR into RGBA pixels, `scale` px per module with a quiet zone — what a camera frame holds. */
function drawQr(
  text: string,
  scale = 6,
  quiet = 4,
): { data: Uint8ClampedArray; width: number; height: number } {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const modules = qr.getModuleCount();
  const side = (modules + quiet * 2) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let row = 0; row < modules; row += 1) {
    for (let col = 0; col < modules; col += 1) {
      if (!qr.isDark(row, col)) continue;
      for (let y = 0; y < scale; y += 1) {
        for (let x = 0; x < scale; x += 1) {
          const at = (((row + quiet) * scale + y) * side + (col + quiet) * scale + x) * 4;
          data[at] = data[at + 1] = data[at + 2] = 0;
        }
      }
    }
  }
  return { data, width: side, height: side };
}

describe('decodeQrFromPixels (the jsQR fallback)', () => {
  it('reads back a friend link drawn by the same generator the app uses', async () => {
    const link = buildInviteLink('https://chat.phufamily.com', { kind: 'friend', token: randomUrlToken() });
    const decoded = await decodeQrFromPixels(drawQr(link));
    expect(decoded).toBe(link);
    expect(parseInviteLink(decoded ?? '')?.kind).toBe('friend');
  });

  it('reads back a group link at a small scale, as a far-away camera would give', async () => {
    const link = buildInviteLink('https://chat.phufamily.com', { kind: 'group', token: randomUrlToken() });
    expect(await decodeQrFromPixels(drawQr(link, 3))).toBe(link);
  });

  it('answers null for a frame with no QR code in it', async () => {
    const blank = { data: new Uint8ClampedArray(200 * 200 * 4).fill(255), width: 200, height: 200 };
    expect(await decodeQrFromPixels(blank)).toBeNull();
  });
});

describe('createNativeQrDetector', () => {
  it('is null where the browser has no BarcodeDetector (Safari on iPhone)', async () => {
    expect(await createNativeQrDetector({})).toBeNull();
  });

  it('is null when the detector exists but cannot read QR codes', async () => {
    class OnlyEan {
      static getSupportedFormats = async () => ['ean_13'];
      async detect() {
        return [];
      }
    }
    expect(await createNativeQrDetector({ BarcodeDetector: OnlyEan })).toBeNull();
  });

  it('is the detector when QR is supported, asked for QR only', async () => {
    const seen: string[][] = [];
    class QrCapable {
      static getSupportedFormats = async () => ['qr_code', 'ean_13'];
      constructor(options: { formats: string[] }) {
        seen.push(options.formats);
      }
      async detect() {
        return [{ rawValue: 'x' }];
      }
    }
    const detector = await createNativeQrDetector({ BarcodeDetector: QrCapable });
    expect(detector).not.toBeNull();
    expect(seen).toEqual([['qr_code']]);
  });

  it('is null when the platform throws while asking', async () => {
    class Broken {
      static getSupportedFormats = async (): Promise<string[]> => {
        throw new Error('nope');
      };
      async detect() {
        return [];
      }
    }
    expect(await createNativeQrDetector({ BarcodeDetector: Broken })).toBeNull();
  });
});
