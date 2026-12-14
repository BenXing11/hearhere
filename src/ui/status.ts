import type { AppSnapshot } from '../core/state';
import type { AppState } from '../core/types';

/**
 * Pure presentation helpers for the shell: what the status line says
 * and when the Scan button is armed. No DOM.
 */

/** Scan is armed whenever an input (camera or demo page) is running. */
export function scanArmed(state: AppState): boolean {
  return ['live', 'ready', 'hovering', 'committing', 'speaking', 'defining'].includes(state);
}

export function statusText(snap: AppSnapshot): string {
  const engine =
    snap.ocrProgress !== null
      ? `Loading OCR engine… ${Math.round(snap.ocrProgress * 100)}%`
      : null;
  if (snap.state === 'scanning') return engine ? `${engine} — scan queued` : 'Scanning…';
  if (engine) return engine;
  switch (snap.state) {
    case 'idle':
      return 'Requesting camera…';
    case 'live':
      return snap.demo
        ? 'Demo page — press Scan, then rest the mouse under a word'
        : 'Live — hold a page under the camera';
    case 'ready': {
      const n = snap.words.length;
      const secs = snap.scan ? ` · ${(snap.scan.ocrMs / 1000).toFixed(1)} s` : '';
      const turned =
        snap.scan && snap.scan.orientationQuarterTurns > 0
          ? ` · rotated ${(snap.scan.orientationQuarterTurns * 90) % 360}°`
          : '';
      return `Ready · ${n} word${n === 1 ? '' : 's'}${secs}${turned}`;
    }
    case 'hovering':
      return 'Pointing — rest a fingertip under a word';
    case 'committing':
      return 'Holding…';
    case 'speaking':
      return 'Speaking…';
    case 'defining':
      return 'Looking it up…';
    case 'error':
      return 'Camera not running';
    default:
      return '';
  }
}
