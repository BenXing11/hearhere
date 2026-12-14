import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerOptions,
  type HandLandmarkerResult,
} from '@mediapipe/tasks-vision';
import { config } from './config';
import type { FingertipSample } from './types';

/**
 * MediaPipe Hand Landmarker (VIDEO mode, one hand). The WASM files and
 * the model are served from the project's public/ folder — no CDN, so it
 * works offline. Inference runs once per new video frame on a ~640 px
 * copy, and the normalized landmark maps back to full camera-image
 * pixels. Never mirrored.
 */

const WASM_PATH = '/mediapipe/wasm';
const MODEL_PATH = '/mediapipe/hand_landmarker.task';
const FINGERTIP = 8; // INDEX_FINGER_TIP

let landmarker: HandLandmarker | null = null;
let delegateUsed: 'GPU' | 'CPU' = 'GPU';
let loading: Promise<void> | null = null;
let lastPresentAt = Number.NEGATIVE_INFINITY;

/** Which delegate the landmarker actually runs on, once loaded. */
export function trackingDelegate(): 'GPU' | 'CPU' | null {
  return landmarker ? delegateUsed : null;
}

/** True when a hand was seen within `holdMs`. Used to guard Scan. */
export function handVisible(holdMs: number): boolean {
  return performance.now() - lastPresentAt <= holdMs;
}

/**
 * Create the landmarker once: GPU first, CPU as the fallback. Safe to
 * call repeatedly; concurrent callers wait on the same load.
 */
/** Landmarker options with the configured thresholds. */
function buildOptions(delegate: 'GPU' | 'CPU'): HandLandmarkerOptions {
  return {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    numHands: config.tracking.numHands,
    minHandDetectionConfidence: config.tracking.minHandDetectionConfidence,
    minTrackingConfidence: config.tracking.minTrackingConfidence,
  };
}

export function initTracking(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    try {
      landmarker = await HandLandmarker.createFromOptions(fileset, buildOptions('GPU'));
      delegateUsed = 'GPU';
    } catch {
      landmarker = await HandLandmarker.createFromOptions(fileset, buildOptions('CPU'));
      delegateUsed = 'CPU';
    }
  })();
  void loading.catch(() => {
    loading = null; // allow a retry when the camera next starts
  });
  return loading;
}

let cpuFallbackTried = false;

/**
 * Swap the GPU landmarker for a CPU one after repeated inference
 * failures. GPU errors usually surface at inference, not at creation.
 */
async function fallBackToCpu(): Promise<void> {
  if (cpuFallbackTried || delegateUsed === 'CPU') return;
  cpuFallbackTried = true;
  const failed = landmarker;
  landmarker = null; // the loop skips frames until the swap completes
  try {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    landmarker = await HandLandmarker.createFromOptions(fileset, buildOptions('CPU'));
    delegateUsed = 'CPU';
    failed?.close();
  } catch {
    // CPU also fails: the loop keeps skipping frames, as before.
  }
}

export interface TrackingLoop {
  stop(): void;
}

/**
 * Run the landmarker once per new video frame. Emits a raw fingertip
 * sample per processed frame and the processing FPS once a second.
 */
export function startTrackingLoop(
  video: HTMLVideoElement,
  onSample: (sample: FingertipSample) => void,
  onFps?: (fps: number) => void,
): TrackingLoop {
  const small = document.createElement('canvas');
  const ctx = small.getContext('2d');
  let lastVideoTime = -1;
  let raf = 0;
  let frames = 0;
  let fpsStart = performance.now();
  let consecutiveErrors = 0;

  const tick = (): void => {
    raf = requestAnimationFrame(tick);
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!landmarker || !ctx || !vw || !vh || video.readyState < 2) return;
    if (video.currentTime === lastVideoTime) return; // only new frames
    lastVideoTime = video.currentTime;

    // A ~640 px copy of the frame — the landmarker's input.
    const w = config.tracking.inputWidthPx;
    const h = Math.max(1, Math.round((vh / vw) * w));
    if (small.width !== w || small.height !== h) {
      small.width = w;
      small.height = h;
    }
    ctx.drawImage(video, 0, 0, w, h);

    const now = performance.now();
    let sample: FingertipSample;
    try {
      const result: HandLandmarkerResult = landmarker.detectForVideo(small, now);
      const hand = result.landmarks[0];
      const tip = hand?.[FINGERTIP];
      if (tip) {
        // Normalized in the fed copy → full camera-image pixels.
        sample = { t: now, present: true, x: tip.x * vw, y: tip.y * vh };
        lastPresentAt = now;
      } else {
        sample = { t: now, present: false, x: 0, y: 0 };
      }
    } catch {
      // A run of inference failures means the delegate is broken: hand
      // the job to CPU (once per session) instead of skipping forever.
      consecutiveErrors += 1;
      if (consecutiveErrors >= config.tracking.cpuFallbackAfterErrors) {
        consecutiveErrors = 0;
        void fallBackToCpu();
      }
      return; // single-frame hiccup: just skip it
    }
    consecutiveErrors = 0;
    onSample(sample);

    frames++;
    const elapsed = now - fpsStart;
    if (elapsed >= 1000) {
      onFps?.(Math.round((frames * 1000) / elapsed));
      frames = 0;
      fpsStart = now;
    }
  };

  raf = requestAnimationFrame(tick);
  return {
    stop: (): void => {
      cancelAnimationFrame(raf);
    },
  };
}
