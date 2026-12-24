/**
 * Shared types. Core owns logic; ui renders snapshots of this state.
 */

/** One typed state store. Definitions/translation stages come later. */
export type AppState =
  | 'idle'
  | 'live'
  | 'scanning'
  | 'ready'
  | 'hovering'
  | 'committing'
  | 'speaking'
  | 'defining'
  | 'error';

/** A recognised word. Box geometry is in camera-image pixels. */
export interface WordRecord {
  text: string;
  box: { x: number; y: number; w: number; h: number };
  /** 0-100 OCR confidence. */
  confidence: number;
  /** Full text of the line this word sits in (context for later stages). */
  lineText: string;
  /** Identity of the OCR line this word sits on, unique within a scan, so
   *  glide reading can tell two lines with identical text apart. */
  lineId: number;
}

/** What the UI shows about the open camera. */
export interface CameraInfo {
  deviceId: string;
  label: string;
  width: number;
  height: number;
}

/** Timing and counters for the last scan. */
export interface ScanStats {
  kept: number;
  dropped: number;
  /** Grayscale + contrast conversion, ms. */
  preprocessMs: number;
  /** worker.recognize, summed over every orientation attempt, ms. */
  ocrMs: number;
  /** Quarter turns clockwise of the winning read (0 = as captured). */
  orientationQuarterTurns: number;
  /** Orientation attempts made this scan. */
  attempts: number;
}

/** One raw fingertip sample (from hand tracking or the mouse). */
export interface FingertipSample {
  /** performance.now(), ms. */
  t: number;
  /** Whether a fingertip is present on the page. */
  present: boolean;
  /** Raw position in camera-image pixels. */
  x: number;
  y: number;
  /** The page moved or the lighting changed too much to trust this frame. */
  unstable?: boolean;
}

/** High-frequency pointing output, consumed by the overlay every frame. */
export interface PointingFrame {
  /** Smoothed fingertip in camera px; null when nothing is present. */
  displayX: number | null;
  displayY: number | null;
  /** Raw fingertip speed, camera px/s. */
  speed: number;
  /** Dwell progress 0-1 while holding still on a word. */
  dwellProgress: number;
  /** Index into the store's words of the hovered word, or null. */
  activeIndex: number | null;
  /** Index of the committed (spoken) word this engagement, or null. */
  committedIndex: number | null;
  /** Median word height, px — the scale pointing tolerances use. */
  medianWordHeight: number;
}
