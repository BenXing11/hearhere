import { config } from './config';
import { compareFrames, type FingerParams, type StabilityResult } from './finger';
import FingerWorker from './finger.worker?worker';
import type {
  FingerFrameDoneMessage,
  FingerFrameMessage,
  FingerFrameReply,
  FingerRequest,
  FingerResponse,
} from './finger.worker';
import type { FingertipSample } from './types';

/**
 * Client for the finger-only tracking worker. The worker compares each frame
 * with the scanned page and returns the fingertip. The scanned page is the
 * reference: the camera and page must stay still after Scan, which the app
 * already asks for.
 */

const params: FingerParams = {
  chromaThreshold: config.finger.chromaThreshold,
  shadowThreshold: config.finger.shadowThreshold,
  minAreaFraction: config.finger.minAreaFraction,
  edgeBandFraction: config.finger.edgeBandFraction,
  maxAreaFraction: config.finger.maxAreaFraction,
  tipRunPx: config.finger.tipRunPx,
  stabilityMeanThreshold: config.finger.stabilityMeanThreshold,
  stabilityChangedFraction: config.finger.stabilityChangedFraction,
  stabilityPixelThreshold: config.finger.stabilityPixelThreshold,
};

let worker: Worker | null = null;
let readyPromise: Promise<void> | null = null;
let resolveReady: (() => void) | null = null;
let rejectReady: ((error: Error) => void) | null = null;
let ready = false;
let nextFrameId = 0;
const frameCallbacks = new Map<number, (reply: FingerFrameReply) => void>();

/** The canvas used only for the two-frame pre-scan stability check. */
let stabilityCanvas: HTMLCanvasElement | null = null;
let stabilityCtx: CanvasRenderingContext2D | null = null;

function handleMessage(msg: FingerResponse): void {
  if (msg.type === 'ready') {
    ready = true;
    const resolve = resolveReady;
    resolveReady = null;
    rejectReady = null;
    resolve?.();
    return;
  }
  if (msg.type === 'error') {
    fail(new Error(msg.message || 'Finger tracking failed.'));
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
  for (const [id, callback] of frameCallbacks) {
    callback({ type: 'frameDone', id } satisfies FingerFrameDoneMessage);
  }
  frameCallbacks.clear();
  reject?.(error);
}

/** Create the worker once. Safe to call repeatedly. */
export function initFingerTracking(): Promise<void> {
  if (readyPromise) return readyPromise;

  const w = new FingerWorker();
  worker = w;
  ready = false;
  const promise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  readyPromise = promise;

  w.onmessage = (event: MessageEvent<FingerResponse>) => handleMessage(event.data);
  w.onerror = (event: ErrorEvent) => {
    fail(new Error(event.message || 'Finger tracking worker failed.'));
  };
  w.onmessageerror = () => {
    fail(new Error('Finger tracking worker message failed.'));
  };

  const init: FingerRequest = { type: 'init', params };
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
export function disposeFingerTracking(): void {
  const reject = rejectReady;
  worker?.terminate();
  worker = null;
  ready = false;
  readyPromise = null;
  resolveReady = null;
  rejectReady = null;
  for (const [id, callback] of frameCallbacks) {
    callback({ type: 'frameDone', id } satisfies FingerFrameDoneMessage);
  }
  frameCallbacks.clear();
  reject?.(new Error('Finger tracking stopped.'));
}

/**
 * Capture the page reference at the processing size. Call this at scan time;
 * the caller closes the bitmap if the scan fails.
 */
export async function captureFingerReference(
  source: HTMLVideoElement | HTMLImageElement,
): Promise<ImageBitmap | null> {
  const vw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const vh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!vw || !vh) return null;
  const width = config.finger.width;
  const height = Math.max(1, Math.round((vh / vw) * width));
  try {
    return await createImageBitmap(source, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'low',
    });
  } catch {
    return null;
  }
}

/** Hand the scanned page to the worker. Takes ownership of the bitmap. */
export function setFingerReference(bitmap: ImageBitmap): void {
  if (!worker || !ready) {
    bitmap.close();
    return;
  }
  const message: FingerRequest = { type: 'reference', bitmap };
  worker.postMessage(message, [bitmap]);
}

/** Forget the page reference, e.g. when the camera or page changes. */
export function resetFingerReference(): void {
  if (!worker || !ready) return;
  const message: FingerRequest = { type: 'reset' };
  worker.postMessage(message);
}

export interface FingerTrackingLoop {
  stop(): void;
}

/**
 * Feed the worker one downscaled frame at a time. Frames that arrive while the
 * worker is busy are dropped, so a slow machine lowers tracking FPS rather
 * than queuing work.
 */
export function startFingerTrackingLoop(
  video: HTMLVideoElement,
  onSample: (sample: FingertipSample) => void,
  onFps?: (fps: number) => void,
): FingerTrackingLoop {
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
    const width = config.finger.width;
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
          const sample: FingertipSample = reply.present
            ? { t: reply.t, present: true, x: reply.x, y: reply.y }
            : { t: reply.t, present: false, x: 0, y: 0, unstable: reply.unstable };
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
        const request: FingerFrameMessage = { type: 'frame', id, bitmap, t, vw, vh };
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

function captureStabilityFrame(video: HTMLVideoElement): ImageData | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  if (!stabilityCanvas) {
    stabilityCanvas = document.createElement('canvas');
    stabilityCtx = stabilityCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!stabilityCanvas || !stabilityCtx) return null;
  const width = config.finger.stabilityWidthPx;
  const height = Math.max(1, Math.round((vh / vw) * width));
  if (stabilityCanvas.width !== width || stabilityCanvas.height !== height) {
    stabilityCanvas.width = width;
    stabilityCanvas.height = height;
  }
  stabilityCtx.drawImage(video, 0, 0, width, height);
  return stabilityCtx.getImageData(0, 0, width, height);
}

/**
 * Compare two frames a moment apart. Used before Scan: a hand in view or a
 * moving page would end up in the reference and become invisible later.
 */
export async function checkViewStable(video: HTMLVideoElement): Promise<StabilityResult> {
  const first = captureStabilityFrame(video);
  await new Promise<void>((resolve) => {
    setTimeout(resolve, config.finger.stabilityGapMs);
  });
  const second = captureStabilityFrame(video);
  if (!first || !second) return { stable: false, mean: 255, changed: 1 };
  return compareFrames(first.data, second.data, first.width, first.height, params);
}
