import { config } from './config';
import type { FingertipSample } from './types';
import TrackingWorker from './tracking.worker?worker';
import type {
  TrackingDelegate,
  TrackingFrameDoneMessage,
  TrackingFrameMessage,
  TrackingFrameReply,
  TrackingInitMessage,
  TrackingResponse,
} from './tracking.worker';

/**
 * MediaPipe Hand Landmarker (VIDEO mode, one hand), running in a dedicated
 * worker so WASM/model loading and per-frame inference never block the main
 * thread. The worker serves the WASM and model from the project's public/
 * folder (no CDN, works offline) and receives a downscaled copy of each new
 * video frame. Landmark coordinates map back to full camera-image pixels.
 * Never mirrored.
 */

let worker: Worker | null = null;
let readyPromise: Promise<void> | null = null;
let resolveReady: (() => void) | null = null;
let rejectReady: ((error: Error) => void) | null = null;
let ready = false;
let delegateUsed: TrackingDelegate = 'GPU';
let lastPresentAt = Number.NEGATIVE_INFINITY;
let nextFrameId = 0;
const frameCallbacks = new Map<number, (reply: TrackingFrameReply) => void>();

/** Which delegate the landmarker actually runs on, once loaded. */
export function trackingDelegate(): 'GPU' | 'CPU' | null {
  return ready ? delegateUsed : null;
}

/** True when a hand was seen within `holdMs`. Used to guard Scan. */
export function handVisible(holdMs: number): boolean {
  return performance.now() - lastPresentAt <= holdMs;
}

function handleMessage(msg: TrackingResponse): void {
  if (msg.type === 'ready') {
    delegateUsed = msg.delegate;
    ready = true;
    const resolve = resolveReady;
    resolveReady = null;
    rejectReady = null;
    resolve?.();
    return;
  }
  if (msg.type === 'error') {
    fail(new Error(msg.message || 'Hand tracking failed to load.'));
    return;
  }
  const callback = frameCallbacks.get(msg.id);
  if (!callback) return;
  frameCallbacks.delete(msg.id);
  callback(msg);
}

function fail(error: Error): void {
  ready = false;
  const reject = rejectReady;
  resolveReady = null;
  rejectReady = null;
  // Release any in-flight frame slot so the loop can keep running.
  for (const [id, callback] of frameCallbacks) {
    callback({ type: 'frameDone', id } satisfies TrackingFrameDoneMessage);
  }
  frameCallbacks.clear();
  reject?.(error);
}

/**
 * Create the landmarker once in the worker: GPU first, CPU as the fallback.
 * Safe to call repeatedly; concurrent callers wait on the same load. A failed
 * load tears the worker down so the next camera start can retry.
 */
export function initTracking(): Promise<void> {
  if (readyPromise) return readyPromise;

  const w = new TrackingWorker();
  worker = w;
  ready = false;
  const promise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  readyPromise = promise;

  w.onmessage = (event: MessageEvent<TrackingResponse>) => handleMessage(event.data);
  w.onerror = (event: ErrorEvent) => {
    fail(new Error(event.message || 'Hand tracking worker failed.'));
  };
  w.onmessageerror = () => {
    fail(new Error('Hand tracking worker message failed.'));
  };

  const init: TrackingInitMessage = {
    type: 'init',
    wasmPath: new URL('/mediapipe/wasm', location.href).href,
    modelPath: new URL('/mediapipe/hand_landmarker.task', location.href).href,
    numHands: config.tracking.numHands,
    minHandDetectionConfidence: config.tracking.minHandDetectionConfidence,
    minTrackingConfidence: config.tracking.minTrackingConfidence,
    cpuFallbackAfterErrors: config.tracking.cpuFallbackAfterErrors,
  };
  w.postMessage(init);

  void promise.catch(() => {
    if (readyPromise !== promise) return;
    readyPromise = null;
    resolveReady = null;
    rejectReady = null;
    ready = false;
    if (worker === w) worker = null;
    w.terminate();
  });

  return promise;
}

/** Terminate the worker; called from the controller's detach. */
export function disposeTracking(): void {
  const reject = rejectReady;
  worker?.terminate();
  worker = null;
  ready = false;
  readyPromise = null;
  resolveReady = null;
  rejectReady = null;
  for (const [id, callback] of frameCallbacks) {
    callback({ type: 'frameDone', id } satisfies TrackingFrameDoneMessage);
  }
  frameCallbacks.clear();
  reject?.(new Error('Hand tracking stopped.'));
}

export interface TrackingLoop {
  stop(): void;
}

/**
 * Feed the worker one downscaled frame at a time. Frames that arrive while
 * the worker is still busy are dropped (backpressure) so a slow machine
 * lowers tracking FPS instead of queuing work or stalling the page.
 */
export function startTrackingLoop(
  video: HTMLVideoElement,
  onSample: (sample: FingertipSample) => void,
  onFps?: (fps: number) => void,
): TrackingLoop {
  let stopped = false;
  let inFlight = false;
  let raf = 0;
  let lastVideoTime = -1;
  let frames = 0;
  let fpsStart = performance.now();

  const tick = (): void => {
    if (stopped) return;
    raf = requestAnimationFrame(tick);
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!ready || inFlight || !vw || !vh || video.readyState < 2) return;
    if (video.currentTime === lastVideoTime) return; // only new frames
    lastVideoTime = video.currentTime;

    inFlight = true;
    const id = ++nextFrameId;
    const t = performance.now();
    const width = config.tracking.inputWidthPx;
    const height = Math.max(1, Math.round((vh / vw) * width));

    createImageBitmap(video, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'low',
    })
      .then((bitmap) => {
        if (stopped || !ready || !worker) {
          bitmap.close();
          inFlight = false;
          return;
        }
        frameCallbacks.set(id, (reply) => {
          inFlight = false;
          if (stopped || reply.type !== 'sample') return;
          if (reply.present) lastPresentAt = performance.now();
          const sample: FingertipSample = reply.present
            ? { t: reply.t, present: true, x: reply.x, y: reply.y }
            : { t: reply.t, present: false, x: 0, y: 0 };
          onSample(sample);

          frames += 1;
          const now = performance.now();
          const elapsed = now - fpsStart;
          if (elapsed >= 1000) {
            onFps?.(Math.round((frames * 1000) / elapsed));
            frames = 0;
            fpsStart = now;
          }
        });
        const request: TrackingFrameMessage = { type: 'frame', id, bitmap, t, vw, vh };
        worker.postMessage(request, [bitmap]);
      })
      .catch(() => {
        inFlight = false;
      });
  };

  raf = requestAnimationFrame(tick);
  return {
    stop: (): void => {
      stopped = true;
      cancelAnimationFrame(raf);
    },
  };
}
