import { locateFingertip, type FingerParams } from './finger';

/**
 * Finger-only tracking worker. The scanned page is kept as a reference image;
 * every new camera frame is compared with it and the topmost point of the
 * hand blob becomes the fingertip. Runs off the main thread so per-frame
 * pixel work never competes with React or the overlay.
 */

export interface FingerInitMessage {
  type: 'init';
  params: FingerParams;
}

export interface FingerReferenceMessage {
  type: 'reference';
  bitmap: ImageBitmap;
}

export interface FingerResetMessage {
  type: 'reset';
}

export interface FingerFrameMessage {
  type: 'frame';
  id: number;
  bitmap: ImageBitmap;
  /** Capture time on the main thread's performance clock, ms. */
  t: number;
  /** Full camera-image size, for mapping back to camera pixels. */
  vw: number;
  vh: number;
}

export type FingerRequest =
  | FingerInitMessage
  | FingerReferenceMessage
  | FingerResetMessage
  | FingerFrameMessage;

export interface FingerReadyMessage {
  type: 'ready';
}

export interface FingerSampleMessage {
  type: 'sample';
  id: number;
  t: number;
  present: boolean;
  x: number;
  y: number;
  /** The view changed too much: page or lighting moved. */
  unstable?: boolean;
}

export interface FingerFrameDoneMessage {
  type: 'frameDone';
  id: number;
}

export interface FingerErrorMessage {
  type: 'error';
  message: string;
}

export type FingerResponse =
  | FingerReadyMessage
  | FingerSampleMessage
  | FingerFrameDoneMessage
  | FingerErrorMessage;

export type FingerFrameReply = FingerSampleMessage | FingerFrameDoneMessage;

interface WorkerScope {
  onmessage: ((event: MessageEvent<FingerRequest>) => void) | null;
  postMessage(message: FingerResponse): void;
}

const scope = self as unknown as WorkerScope;

let params: FingerParams | null = null;
let reference: Uint8ClampedArray | null = null;
let referenceWidth = 0;
let referenceHeight = 0;
let previous: { x: number; y: number } | null = null;
let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;

function ensureCanvas(width: number, height: number): OffscreenCanvasRenderingContext2D | null {
  if (!canvas || canvas.width !== width || canvas.height !== height) {
    canvas = new OffscreenCanvas(width, height);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  }
  return ctx;
}

function setReference(bitmap: ImageBitmap): void {
  try {
    const context = ensureCanvas(bitmap.width, bitmap.height);
    if (!context) return;
    context.clearRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    reference = image.data;
    referenceWidth = bitmap.width;
    referenceHeight = bitmap.height;
    previous = null;
  } catch {
    reference = null;
    referenceWidth = 0;
    referenceHeight = 0;
    previous = null;
  } finally {
    bitmap.close();
  }
}

function onFrame(msg: FingerFrameMessage): void {
  const bitmap = msg.bitmap;
  try {
    if (!params || !reference) {
      scope.postMessage({ type: 'sample', id: msg.id, t: msg.t, present: false, x: 0, y: 0 });
      return;
    }
    if (bitmap.width !== referenceWidth || bitmap.height !== referenceHeight) {
      scope.postMessage({ type: 'sample', id: msg.id, t: msg.t, present: false, x: 0, y: 0 });
      return;
    }

    const context = ensureCanvas(bitmap.width, bitmap.height);
    if (!context) {
      scope.postMessage({ type: 'sample', id: msg.id, t: msg.t, present: false, x: 0, y: 0 });
      return;
    }

    context.clearRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);

    const found = locateFingertip(
      image.data,
      reference,
      bitmap.width,
      bitmap.height,
      params,
      previous,
    );

    if (!found.present) {
      previous = null;
      scope.postMessage({
        type: 'sample',
        id: msg.id,
        t: msg.t,
        present: false,
        x: 0,
        y: 0,
        unstable: found.unstable,
      });
      return;
    }

    previous = { x: found.x, y: found.y };
    // Processing-frame pixels -> full camera-image pixels.
    const x = (found.x / bitmap.width) * msg.vw;
    const y = (found.y / bitmap.height) * msg.vh;
    scope.postMessage({ type: 'sample', id: msg.id, t: msg.t, present: true, x, y });
  } catch {
    // A single failed frame must not tear down the tracker.
    scope.postMessage({ type: 'frameDone', id: msg.id });
  } finally {
    bitmap.close();
  }
}

scope.onmessage = (event: MessageEvent<FingerRequest>): void => {
  const msg = event.data;
  if (msg.type === 'init') {
    params = msg.params;
    scope.postMessage({ type: 'ready' });
    return;
  }
  if (msg.type === 'reference') {
    setReference(msg.bitmap);
    return;
  }
  if (msg.type === 'reset') {
    reference = null;
    referenceWidth = 0;
    referenceHeight = 0;
    previous = null;
    return;
  }
  onFrame(msg);
};
