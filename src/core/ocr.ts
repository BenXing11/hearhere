import { config } from './config';
import {
  bestOrientationIndex,
  orientationOrder,
  rotatedSize,
  sourceBoxFromRotated,
  type Box,
  type OrientationScore,
} from './orientation';
import type { ScanStats, WordRecord } from './types';
import { OEM, createWorker } from 'tesseract.js';

type TesseractWorker = Awaited<ReturnType<typeof createWorker>>;

/**
 * OCR: one Tesseract worker for the whole session, created at startup.
 * A scan grabs a single frame at full camera resolution, converts it to
 * grayscale with mild contrast, then walks blocks > paragraphs > lines >
 * words. Recent tesseract.js returns only text by default, so we request
 * blocks.
 *
 * The camera often sees the page sideways, and Tesseract then reads the
 * text with the wrong direction — confident-looking garbage. A scan
 * therefore tries quarter-turn orientations, keeps the best read, and
 * maps word boxes back to camera-image pixels.
 */

let worker: TesseractWorker | null = null;
let loading: Promise<void> | null = null;
/** Orientation that won the last confident scan; tried first next time. */
let lastGoodQuarterTurns: number | null = null;

/**
 * Create the worker once. Safe to call repeatedly; concurrent callers wait
 * on the same load. onProgress reports 0-1 while the engine is loading.
 */
export function initOcr(onProgress: (progress: number) => void): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const w = await createWorker('eng', OEM.LSTM_ONLY, {
      logger: (m: { status: string; progress: number }) => {
        // "recognizing text" progress belongs to a scan, not engine load.
        if (m.status !== 'recognizing text' && Number.isFinite(m.progress)) {
          onProgress(m.progress);
        }
      },
    });
    await w.setParameters({
      user_defined_dpi: config.scan.userDefinedDpi,
      tessedit_pageseg_mode: config.scan.pageSegmentationMode,
    });
    worker = w;
  })();
  void loading.catch(() => {
    loading = null; // allow a retry on the next scan
  });
  return loading;
}

export interface ScanOutcome {
  words: WordRecord[];
  stats: ScanStats;
  /** The image the winning pass read, upright. Debug preview material. */
  processed: HTMLCanvasElement;
}

// One reusable offscreen buffer at camera resolution (processing, not presentation).
const grabCanvas = document.createElement('canvas');
const grabCtx = grabCanvas.getContext('2d', { willReadFrequently: true });

/**
 * A fresh canvas holding the preprocessed frame rotated clockwise by
 * quarterTurns. Fresh per call so the async worker can never see a
 * buffer we are about to redraw, and so the winner's image can be kept
 * as the debug preview.
 */
function drawRotated(quarterTurns: number): HTMLCanvasElement {
  const k = (((quarterTurns % 4) + 4) % 4);
  const size = rotatedSize(grabCanvas.width, grabCanvas.height, k);
  const out = document.createElement('canvas');
  out.width = size.w;
  out.height = size.h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
  if (k === 1) {
    ctx.translate(size.w, 0);
    ctx.rotate(Math.PI / 2);
  } else if (k === 2) {
    ctx.translate(size.w, size.h);
    ctx.rotate(Math.PI);
  } else if (k === 3) {
    ctx.translate(0, size.h);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.drawImage(grabCanvas, 0, 0);
  return out;
}

/** A filtered word from one orientation pass, in rotated-image pixels. */
interface KeptWord {
  text: string;
  confidence: number;
  box: Box;
  lineText: string;
}

/** One orientation pass: its words and how well the read went. */
interface OrientationRun {
  quarterTurns: number;
  score: OrientationScore;
  kept: KeptWord[];
  dropped: number;
  recognizeMs: number;
}

/** Recognize the preprocessed frame at one orientation. */
async function readAt(quarterTurns: number): Promise<OrientationRun> {
  const w = worker;
  if (!w) throw new Error('the OCR engine is still loading');
  const t0 = performance.now();
  const { data } = await w.recognize(drawRotated(quarterTurns), {}, { blocks: true });
  const recognizeMs = performance.now() - t0;

  const kept: KeptWord[] = [];
  let dropped = 0;
  // Confidence across EVERY word, kept or not — a wrong orientation
  // misreads the page as flipped garbage and drags the mean down.
  let confSum = 0;
  let confCount = 0;
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const lineText = line.text.trim();
        for (const raw of line.words ?? []) {
          const text = raw.text.trim();
          if (Number.isFinite(raw.confidence)) {
            confSum += raw.confidence;
            confCount += 1;
          }
          // Drop tokens with no letters or digits.
          if (!/[a-z0-9]/i.test(text)) {
            dropped += 1;
            continue;
          }
          // Drop very low confidence words.
          if (!Number.isFinite(raw.confidence) || raw.confidence < config.scan.minWordConfidence) {
            dropped += 1;
            continue;
          }
          const { x0, y0, x1, y1 } = raw.bbox;
          kept.push({
            text,
            confidence: raw.confidence,
            box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
            lineText,
          });
        }
      }
    }
  }
  return {
    quarterTurns,
    score: {
      quarterTurns,
      meanConfidence: confCount > 0 ? confSum / confCount : Number.NEGATIVE_INFINITY,
      keptCount: kept.length,
    },
    kept,
    dropped,
    recognizeMs,
  };
}

export async function scanFrame(source: HTMLVideoElement | HTMLImageElement): Promise<ScanOutcome> {
  if (!grabCtx) throw new Error('Canvas 2D is unavailable in this browser.');
  if (!worker) throw new Error('the OCR engine is still loading');

  // The live camera or the bundled demo page — same pipeline either way.
  const vw = source instanceof HTMLImageElement ? source.naturalWidth : source.videoWidth;
  const vh = source instanceof HTMLImageElement ? source.naturalHeight : source.videoHeight;
  if (!vw || !vh) throw new Error('no frame to scan yet — the input has not delivered pixels');

  const t0 = performance.now();
  grabCanvas.width = vw;
  grabCanvas.height = vh;
  grabCtx.drawImage(source, 0, 0, vw, vh);

  // Grayscale + mild contrast around the 128 midpoint.
  const image = grabCtx.getImageData(0, 0, vw, vh);
  const d = image.data;
  const contrast = config.scan.contrast;
  for (let i = 0; i < d.length; i += 4) {
    const grey = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const stretched = (grey - 128) * contrast + 128;
    const v = stretched < 0 ? 0 : stretched > 255 ? 255 : stretched;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  grabCtx.putImageData(image, 0, 0);
  const preprocessMs = performance.now() - t0;

  // Try orientations until one reads confidently; keep the best otherwise.
  const order = orientationOrder(config.scan.orientationCandidates, lastGoodQuarterTurns);
  const runs: OrientationRun[] = [];
  let winning: OrientationRun | null = null;
  for (const quarterTurns of order) {
    const run = await readAt(quarterTurns);
    runs.push(run);
    if (run.score.meanConfidence >= config.scan.orientationMinMeanConfidence) {
      winning = run;
      break;
    }
  }
  if (!winning) {
    const best = bestOrientationIndex(runs.map((r) => r.score));
    if (best < 0) throw new Error('no orientations were tried');
    winning = runs[best];
  }
  const win = winning;
  if (win.score.meanConfidence >= config.scan.orientationMinMeanConfidence) {
    lastGoodQuarterTurns = win.quarterTurns; // skip straight to it next scan
  }

  // Boxes come back in rotated-image pixels; the rest of the app works
  // in camera-image pixels.
  const words: WordRecord[] = win.kept.map((word) => ({
    text: word.text,
    confidence: word.confidence,
    lineText: word.lineText,
    box: sourceBoxFromRotated(word.box, vw, vh, win.quarterTurns),
  }));

  return {
    words,
    stats: {
      kept: words.length,
      dropped: win.dropped,
      preprocessMs,
      ocrMs: runs.reduce((sum, r) => sum + r.recognizeMs, 0),
      orientationQuarterTurns: win.quarterTurns,
      attempts: runs.length,
    },
    processed: drawRotated(win.quarterTurns),
  };
}
