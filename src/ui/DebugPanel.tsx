import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { config } from '../core/config';
import { controller, store } from './controller';
import './DebugPanel.css';

/**
 * Debug extras: the mouse-as-fingertip toggle (camera mode), scan
 * stats, and the processed frame OCR actually saw — drawn imperatively
 * into the preview canvas from an effect, never per-frame React work.
 */
export function DebugPanel() {
  const snap = useSyncExternalStore(store.subscribe, store.get);
  const preview = useRef<HTMLCanvasElement>(null);
  const [mouseMode, setMouseMode] = useState(false);

  useEffect(() => {
    const source = snap.processedFrame;
    const canvas = preview.current;
    if (!snap.debug || !source || !canvas) return;
    if (canvas.width !== source.width || canvas.height !== source.height) {
      canvas.width = source.width;
      canvas.height = source.height;
    }
    canvas.style.maxWidth = `min(${config.debug.previewMaxWidthPx}px, 100%)`;
    canvas.getContext('2d')?.drawImage(source, 0, 0);
  }, [snap.debug, snap.processedFrame]);

  const stats = snap.scan
    ? `OCR ${Math.round(snap.scan.ocrMs)} ms · grayscale ${Math.round(snap.scan.preprocessMs)} ms · kept ${snap.scan.kept} · dropped ${snap.scan.dropped} · orientation ${(snap.scan.orientationQuarterTurns * 90) % 360}° · attempts ${snap.scan.attempts}`
    : 'No scan yet.';

  return (
    <section id="debugPanel" className="debugPanel" hidden={!snap.debug}>
      <label className="field" hidden={snap.demo}>
        <input
          id="mouseModeToggle"
          type="checkbox"
          checked={mouseMode}
          onChange={(e) => {
            setMouseMode(e.target.checked);
            controller.setMouseMode(e.target.checked);
          }}
        />
        Mouse as fingertip (debug)
      </label>
      <div id="debugStats" className="debugStats">
        {stats}
      </div>
      <canvas id="processedView" ref={preview} />
    </section>
  );
}
