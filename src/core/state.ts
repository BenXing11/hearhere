import type { AppState, CameraInfo, ScanStats, WordRecord } from './types';

/**
 * The single app state store. Core modules write; ui renders snapshots.
 * Plain pub/sub — no framework, no persistence.
 */

/** Which input the frame is showing: demo page, live camera, or neither. */
export type SourceMode = 'demo' | 'camera' | 'off';

export interface AppSnapshot {
  state: AppState;
  /** Words from the last successful scan. */
  words: WordRecord[];
  /** Last scan's stats. */
  scan: ScanStats | null;
  /** True in demo mode: the bundled sample page replaces the camera. */
  demo: boolean;
  /** Active input: demo page, camera, or camera-off placeholder. */
  mode: SourceMode;
  /** Explanation/translation language id (shared/languages.mjs). */
  language: string;
  /** Camera mode: the mouse drives pointing instead of the hand. */
  mouse: boolean;
  /** Device the camera row picked (requested or open); null when off. */
  cameraId: string | null;
  /** Non-null shows the error notice. */
  error: string | null;
  camera: CameraInfo | null;
  /** Video inputs; labels only appear after camera permission is granted. */
  devices: MediaDeviceInfo[];
  /** OCR engine load progress 0-1; null when loaded or not started. */
  ocrProgress: number | null;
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
    demo: false,
    mode: 'off',
    language: 'simple',
    mouse: false,
    error: null,
    camera: null,
    cameraId: null,
    devices: [],
    ocrProgress: null,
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
