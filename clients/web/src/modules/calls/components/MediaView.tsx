import { useEffect, useRef } from 'react';

/**
 * A `<video>` or `<audio>` bound to a `MediaStream`. `srcObject` is a property,
 * not an attribute, so it can only be set from an effect.
 *
 * The remote stream plays **twice by design, once**: the `<audio>` carries the
 * sound and the `<video>` is `muted`, so a video call is not heard double and a
 * voice call needs no video element at all. `playsInline` is what stops iOS
 * Safari taking a call fullscreen into its own player.
 *
 * `autoPlay` is allowed here because the person has just clicked (Call or
 * Accept); a browser that still refuses leaves the picture frozen but the call
 * itself intact.
 */
export function MediaView({
  stream,
  kind,
  muted = false,
  mirrored = false,
  label,
  className = '',
}: {
  readonly stream: MediaStream | null;
  readonly kind: 'video' | 'audio';
  readonly muted?: boolean;
  /** A self-view is drawn mirrored, as a mirror would. */
  readonly mirrored?: boolean;
  readonly label?: string;
  readonly className?: string;
}) {
  const element = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const node = element.current;
    if (node === null) return;
    if (node.srcObject !== stream) node.srcObject = stream;
    if (stream !== null) void node.play().catch(() => undefined);
  }, [stream]);

  if (kind === 'audio') {
    return <audio ref={element} autoPlay data-testid="call-remote-audio" />;
  }
  return (
    <video
      ref={element}
      autoPlay
      playsInline
      muted={muted}
      aria-label={label}
      className={`${mirrored ? '-scale-x-100' : ''} ${className}`}
    />
  );
}
