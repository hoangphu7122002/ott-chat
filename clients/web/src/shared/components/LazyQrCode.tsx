import { Suspense, lazy } from 'react';

/**
 * The QR generator (`qrcode-generator`, ~20 KB) is its own chunk: the shell and
 * the conversation list never draw a QR, and a person who does pays for it once,
 * when the dialog first opens. The placeholder is the QR's own box, so nothing
 * jumps when it arrives.
 */
const QrCodeChunk = lazy(async () => {
  const module = await import('@web/shared/components/QrCode');
  return { default: module.QrCode };
});

export function LazyQrCode({ value, label }: { readonly value: string; readonly label: string }) {
  return (
    <Suspense
      fallback={
        <div
          role="img"
          aria-label={label}
          aria-busy="true"
          className="h-48 w-48 rounded-field bg-surface-hover"
        />
      }
    >
      <QrCodeChunk value={value} label={label} />
    </Suspense>
  );
}
