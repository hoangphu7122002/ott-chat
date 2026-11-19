import qrcode from 'qrcode-generator';

/**
 * A QR code drawn locally as an inline SVG: the URL never leaves the browser
 * (no image service), and it needs no `data:` image, which the CSP may refuse.
 * Black on white regardless of theme — scanners need the contrast.
 */
export function QrCode({ value, label }: { readonly value: string; readonly label: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const size = count + quiet * 2;
  const cells: string[] = [];
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) cells.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
    }
  }
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="h-48 w-48 rounded-field bg-white"
    >
      <path d={cells.join('')} fill="#000" />
    </svg>
  );
}
