import type { AppState, CameraInfo, ScanStats, WordRecord } from './types';

/**
 * The single app state store. Core modules write; ui renders snapshots.
 * Plain pub/sub — no framework, no persistence.
 */
export interface AppSnapshot {
  state: AppState;
  /** Words from the last successful scan. */
  words: WordRecord[];
  /** Last scan's stats, for the status line and debug panel. */
  scan: ScanStats | null;
  /** Latest processed (grayscale) frame, for the debug panel. */
  processedFrame: HTMLCanvasElement | null;
  /** True in demo mode: the bundled sample page replaces the camera. */
  demo: boolean;
  /** Non-null shows the error banner. */
  error: string | null;
  camera: CameraInfo | null;
  /** Video inputs; labels only appear after camera permission is granted. */
  devices: MediaDeviceInfo[];
  /** OCR engine load progress 0-1; null when loaded or not started. */
  ocrProgress: number | null;
  debug: boolean;
}

type Listener = (snap: AppSnapshot) => void;

export interface Store {
  get(): AppSnapshot;
  set(patch: Partial<AppSnapshot>): void;
  subscribe(listener: Listener): () => void;
}

export function createStore(): Store {
  let snap: AppSnapshot = {
    state: 'idle',
    words: [],
    scan: null,
    processedFrame: null,
    demo: false,
    error: null,
    camera: null,
    devices: [],
    ocrProgress: null,
    debug: false,
  };
  const listeners = new Set<Listener>();
  return {
    get: () => snap,
    set(patch) {
      snap = { ...snap, ...patch };
      listeners.forEach((fn) => fn(snap));
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(snap);
      return () => listeners.delete(listener);
    },
  };
}
