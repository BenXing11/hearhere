import { memo, useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { controller, store } from './controller';
import { ExplainCard } from './ExplainCard';

interface StageProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  demoRef: RefObject<HTMLImageElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  frameRef: RefObject<HTMLDivElement | null>;
}

/**
 * The capture frame: a 16:9 box under the tagline, as wide as the tagline
 * text. It holds the live video, the pre-scanned demo page, the overlay
 * canvas, the definition card and the Demo pill. `video`, the demo image,
 * the canvas and the frame itself mount once and are never re-created — the
 * controller attaches to those nodes and writes to the canvas at frame rate.
 * Only the demo page's fade and the status/error text re-render with the
 * store.
 */
export const Stage = memo(function Stage({
  videoRef,
  demoRef,
  canvasRef,
  frameRef,
}: StageProps) {
  const snap = useSyncExternalStore(store.subscribe, store.get);
  const demo = snap.demo;
  const live = snap.mode === 'camera' && snap.camera !== null;
  const starting = snap.mode === 'camera' && snap.camera === null && snap.state !== 'error';
  const camError = snap.mode === 'camera' && snap.state === 'error';
  const [ready, setReady] = useState(false);

  /* The demo page fades in over the frame's black interior once loaded.
     Resetting data-ready and re-adding it on the next frame replays the CSS
     animation even for a cached image. The language picker never swaps the
     page, so this only tracks whether demo mode is showing. */
  useEffect(() => {
    if (!demo) {
      setReady(false);
      return undefined;
    }
    const img = demoRef.current;
    if (!img) return undefined;
    setReady(false);
    let raf = 0;
    if (img.complete && img.naturalWidth) {
      raf = requestAnimationFrame(() => setReady(true));
    }
    return () => cancelAnimationFrame(raf);
  }, [demo, demoRef]);

  const className = `camera-frame${live ? ' camera-frame--live' : ''}${
    demo ? ' camera-frame--demo' : ''
  }`;

  return (
    <div id="frame" className={className} ref={frameRef} role="region" aria-label="Capture frame">
      <video
        ref={videoRef}
        className="camera-video"
        muted
        playsInline
        autoPlay
        aria-label="Camera preview"
      />
      <img
        ref={demoRef}
        className="camera-demo"
        alt="Pre-scanned sample page"
        draggable={false}
        data-ready={ready ? '' : undefined}
        onLoad={() => {
          if (demo) setReady(true);
        }}
      />
      <canvas id="overlay" ref={canvasRef} aria-hidden="true" />
      <ExplainCard />

      {!demo && !live && (
        <div
          className={`camera-status${camError ? ' camera-status--error' : ''}`}
          role={camError ? 'alert' : 'status'}
        >
          {starting && <span>Starting camera…</span>}
          {snap.mode === 'off' && <span>Camera off</span>}
          {camError && (
            <>
              <span>{snap.error}</span>
              <button
                type="button"
                className="camera-retry"
                onClick={() => controller.retry()}
              >
                Try again
              </button>
            </>
          )}
        </div>
      )}

      {(demo || live) && snap.error && (
        <div className="frame-error" role="alert">
          {snap.error}
        </div>
      )}

      {/* No stopPropagation on purpose: the FaultyTerminal background listens on
          window, so toggling degausses the terminal like every other press. */}
      <button
        type="button"
        role="switch"
        aria-checked={demo}
        className="frame-toggle"
        onClick={() => controller.setDemo(!demo)}
      >
        <span className="frame-toggle-track" aria-hidden="true">
          <span className="frame-toggle-knob" />
        </span>
        Demo
      </button>
    </div>
  );
});
