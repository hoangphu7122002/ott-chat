import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useI18n } from '@web/shared/i18n';
import { Button } from '@web/shared/ui';
import type { DecodedImage } from './avatarImage';
import {
  anchorOf,
  cropSpecFor,
  fillView,
  fillZoom,
  fitView,
  maxZoom,
  panBy,
  pinchFactor,
  rotateView,
  stageLayout,
  viewAfterKey,
  wheelZoomFactor,
  zoomBy,
  zoomText,
  zoomTo,
} from './cropModel';
import type { CropShape, CropView, Point, Size } from './cropModel';
import { paintPreview, paintStage } from './cropPaint';

/**
 * The crop editor (D-166): the stage a person moves a photo on, the controls
 * that move it for them, and previews at the sizes it will really be shown.
 * Shared by the profile avatar, a group's photo and the profile cover; what
 * differs is the {@link CropShape}, and so the frame cut out of the dimmed ring
 * (a circle, a soft square, or a wide rounded banner).
 *
 * It is **controlled**: the {@link CropView} lives in the picker, which needs it
 * when "Use" is pressed. Every change goes through `cropModel.ts`, which clamps
 * it, so nothing here can leave the photo off the frame.
 *
 * Input, all on the stage, all pointer events (a mouse, a finger and a stylus
 * are the same code, and the same in a Capacitor WebView):
 *  - one pointer drags; two pointers pinch (about their midpoint) and drag;
 *  - the wheel zooms about the cursor, and a trackpad pinch (a wheel with
 *    `ctrlKey`) too — a non-passive listener, because React's is passive and
 *    could not stop the page from zooming;
 *  - the keyboard: arrows move, `+`/`-` zoom, `Home` resets;
 *  - `touch-action: none`, or the browser would claim the gesture for scrolling.
 *
 * The stage, the previews and the output all paint through `cropPaint.ts`, so
 * what is shown is what is uploaded.
 */

const FRAME_CLASS: Record<CropShape, string> = {
  circle: 'rounded-pill',
  square: 'rounded-panel',
  banner: 'rounded-panel',
};

/** The widest the stage grows: a square stage is a comfortable thumb target, a banner stage needs the width. */
const STAGE_MAX_WIDTH: Record<CropShape, string> = {
  circle: 'max-w-sm',
  square: 'max-w-sm',
  banner: 'max-w-xl',
};

const DEFAULT_STAGE_WIDTH = 320;
const dprNow = (): number =>
  Math.min(2, Math.max(1, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));

export interface ImageCropEditorProps {
  /** The picked photo, already reduced to a size that is cheap to repaint. */
  readonly photo: DecodedImage;
  readonly shape: CropShape;
  readonly view: CropView;
  readonly onChange: (view: CropView) => void;
  /** While saving: the stage and the controls stop answering. */
  readonly disabled?: boolean;
}

/** The size a preview is drawn at, in CSS pixels: what the crop really becomes in the app. */
const AVATAR_PREVIEW_SIZES = [96, 40] as const;

export function ImageCropEditor({ photo, shape, view, onChange, disabled = false }: ImageCropEditorProps) {
  const { t } = useI18n();
  const hintId = `${useId()}-hint`;
  const aspect = cropSpecFor(shape).aspect;
  const image: Size = photo;

  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(DEFAULT_STAGE_WIDTH);
  const layout = stageLayout(width, aspect);

  // The latest view and geometry, readable from event handlers that outlive a render.
  const latest = useRef({ view, image, aspect, layout, disabled });
  latest.current = { view, image, aspect, layout, disabled };
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const emit = (next: CropView) => {
    latest.current = { ...latest.current, view: next };
    onChangeRef.current(next);
  };

  // --- the stage follows the width it is given ---------------------------------
  useLayoutEffect(() => {
    const element = wrap.current;
    if (element === null) return;
    const measure = () => {
      const measured = Math.floor(element.getBoundingClientRect().width);
      if (measured > 0) setWidth(measured);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // --- painting ---------------------------------------------------------------
  const previews = useRef(new Map<number, HTMLCanvasElement>());
  const bannerPreview = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = stage.current;
    const context = canvas?.getContext('2d') ?? null;
    if (canvas === null || context === null) return;
    const dpr = dprNow();
    canvas.width = Math.round(layout.stage.width * dpr);
    canvas.height = Math.round(layout.stage.height * dpr);
    paintStage(context, photo.source as CanvasImageSource, image, view, aspect, layout, shape, dpr);
  }, [photo, image, view, aspect, layout, shape]);

  useEffect(() => {
    const dpr = dprNow();
    const draw = (canvas: HTMLCanvasElement | null | undefined, size: Size) => {
      const context = canvas?.getContext('2d') ?? null;
      if (canvas === null || canvas === undefined || context === null) return;
      canvas.width = Math.round(size.width * dpr);
      canvas.height = Math.round(size.height * dpr);
      paintPreview(context, photo.source as CanvasImageSource, image, view, aspect, size, dpr);
    };
    if (shape === 'banner') {
      const banner = bannerPreview.current;
      const measured = banner === null ? 0 : Math.floor(banner.getBoundingClientRect().width);
      const bannerWidth = measured > 0 ? measured : 240;
      draw(banner, { width: bannerWidth, height: bannerWidth / aspect });
    } else {
      for (const edge of AVATAR_PREVIEW_SIZES)
        draw(previews.current.get(edge), { width: edge, height: edge });
    }
  }, [photo, image, view, aspect, shape, width]);

  // --- the wheel and a trackpad pinch (needs a non-passive listener) -------------
  useEffect(() => {
    const element = stage.current;
    if (element === null) return;
    const onWheel = (event: WheelEvent) => {
      const state = latest.current;
      event.preventDefault();
      if (state.disabled) return;
      const rect = element.getBoundingClientRect();
      const anchor = anchorOf(
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        state.layout.frame,
      );
      emit(zoomBy(state.view, wheelZoomFactor(event), state.image, state.aspect, anchor));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
    // `emit` reads only refs, so it is stable in effect.
  }, []);

  // --- pointers: one drags, two pinch ---------------------------------------------
  const pointers = useRef(new Map<number, Point>());
  const gap = useRef(0);

  const gapOf = (): number => {
    const [a, b] = [...pointers.current.values()];
    return a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y);
  };
  const midpointOf = (): Point => {
    const [a, b] = [...pointers.current.values()];
    return a === undefined || b === undefined ? { x: 0, y: 0 } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (latest.current.disabled) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) gap.current = gapOf();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const before = pointers.current.get(event.pointerId);
    const state = latest.current;
    if (before === undefined || state.disabled) return;
    const after = { x: event.clientX, y: event.clientY };
    const frame = state.layout.frame;

    if (pointers.current.size === 1) {
      pointers.current.set(event.pointerId, after);
      emit(
        panBy(
          state.view,
          (after.x - before.x) / frame.width,
          (after.y - before.y) / frame.height,
          state.image,
          state.aspect,
        ),
      );
      return;
    }

    const oldMid = midpointOf();
    pointers.current.set(event.pointerId, after);
    const nextGap = gapOf();
    const mid = midpointOf();
    const rect = event.currentTarget.getBoundingClientRect();
    const anchor = anchorOf({ x: mid.x - rect.left, y: mid.y - rect.top }, frame);
    const zoomed = zoomBy(state.view, pinchFactor(gap.current, nextGap), state.image, state.aspect, anchor);
    gap.current = nextGap;
    // Two fingers moving together still drag.
    emit(
      panBy(
        zoomed,
        (mid.x - oldMid.x) / frame.width,
        (mid.y - oldMid.y) / frame.height,
        state.image,
        state.aspect,
      ),
    );
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(event.pointerId);
    gap.current = pointers.current.size === 2 ? gapOf() : 0;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = viewAfterKey(view, event.key, image, aspect);
    if (next === null) return;
    event.preventDefault();
    emit(next);
  };

  // --- the controls -------------------------------------------------------------
  const top = maxZoom(image, view.rotation, aspect);
  const fill = fillZoom(image, view.rotation, aspect);
  const atFit = view.zoom <= 1.001 && view.x === 0 && view.y === 0;
  const atFill = Math.abs(view.zoom - fill) < 0.001 && view.x === 0 && view.y === 0;
  const zoomLabel = t('crop.zoomValue', { zoom: zoomText(view.zoom) });
  const zoomSpoken = t('crop.zoomValueText', { zoom: zoomText(view.zoom) });

  return (
    <div className="min-w-0 space-y-3">
      <div ref={wrap} className={`w-full ${STAGE_MAX_WIDTH[shape]}`}>
        <canvas
          ref={stage}
          role="group"
          aria-label={t(shape === 'banner' ? 'crop.stageCover' : 'crop.stageAvatar')}
          aria-describedby={hintId}
          aria-disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onLostPointerCapture={onPointerEnd}
          onKeyDown={onKeyDown}
          style={{ width: layout.stage.width, height: layout.stage.height }}
          className="block max-w-full cursor-grab touch-none rounded-panel bg-surface-hover select-none active:cursor-grabbing"
        />
      </div>
      <p id={hintId} className="text-xs text-text-muted">
        {t('crop.hint')}
      </p>

      <div className={`flex w-full items-center gap-2 ${STAGE_MAX_WIDTH[shape]}`}>
        <Button
          variant="quiet"
          aria-label={t('crop.zoomOut')}
          disabled={disabled || view.zoom <= 1}
          onClick={() => emit(zoomTo(view, view.zoom - 0.25, image, aspect))}
          className="px-3 text-lg leading-none"
        >
          <span aria-hidden="true">−</span>
        </Button>
        <input
          type="range"
          aria-label={t('crop.zoom')}
          aria-valuetext={zoomSpoken}
          min={1}
          max={top}
          step={0.01}
          value={view.zoom}
          disabled={disabled}
          onChange={(event) => emit(zoomTo(view, Number(event.target.value), image, aspect))}
          className="min-w-0 flex-1 accent-accent"
        />
        <Button
          variant="quiet"
          aria-label={t('crop.zoomIn')}
          disabled={disabled || view.zoom >= top}
          onClick={() => emit(zoomTo(view, view.zoom + 0.25, image, aspect))}
          className="px-3 text-lg leading-none"
        >
          <span aria-hidden="true">+</span>
        </Button>
        <span aria-hidden="true" className="w-10 shrink-0 text-right text-xs tabular-nums text-text-muted">
          {zoomLabel}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          aria-pressed={atFit}
          title={t('crop.fitHint')}
          disabled={disabled}
          onClick={() => emit(fitView(view.rotation))}
        >
          {t('crop.fit')}
        </Button>
        <Button
          variant="secondary"
          aria-pressed={atFill}
          title={t('crop.fillHint')}
          disabled={disabled}
          onClick={() => emit(fillView(image, aspect, view.rotation))}
        >
          {t('crop.fill')}
        </Button>
        <Button
          variant="secondary"
          title={t('crop.rotateHint')}
          disabled={disabled}
          onClick={() => emit(rotateView(view, image, aspect))}
        >
          {t('crop.rotate')}
        </Button>
        <Button variant="quiet" disabled={disabled} onClick={() => emit(fillView(image, aspect, 0))}>
          {t('crop.reset')}
        </Button>
      </div>

      <div className="space-y-2" data-testid="crop-previews">
        <p className="text-xs font-medium text-text-secondary">{t('crop.previewTitle')}</p>
        {shape === 'banner' ? (
          <div
            aria-hidden="true"
            className="w-full max-w-60 overflow-hidden rounded-panel border border-hairline bg-panel-bg"
          >
            <canvas
              ref={bannerPreview}
              className="block h-auto w-full"
              style={{ aspectRatio: String(aspect) }}
            />
            <div className="flex items-center gap-2 px-3 pb-3">
              <span className="-mt-4 size-9 shrink-0 rounded-pill bg-surface-hover ring-2 ring-panel-bg" />
              <span className="h-2 w-16 rounded-pill bg-surface-hover" />
            </div>
          </div>
        ) : (
          <div aria-hidden="true" className="flex items-end gap-4">
            {AVATAR_PREVIEW_SIZES.map((edge) => (
              <div key={edge} className="flex flex-col items-center gap-1">
                <canvas
                  ref={(element) => {
                    if (element === null) previews.current.delete(edge);
                    else previews.current.set(edge, element);
                  }}
                  style={{ width: edge, height: edge }}
                  className={`block border border-hairline ${FRAME_CLASS[shape]}`}
                />
                <span className="text-xs text-text-muted">
                  {t(edge === 96 ? 'crop.previewProfile' : 'crop.previewList')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
