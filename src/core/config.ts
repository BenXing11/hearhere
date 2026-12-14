import { PSM } from 'tesseract.js';

/**
 * HearHere — every tunable number lives in this file.
 * All pixel values are camera-image pixels unless the name says otherwise.
 */
export const config = {
  camera: {
    /** Ask for the highest resolution the device will deliver. */
    idealWidth: 4096,
    idealHeight: 3072,
  },

  scan: {
    /** Grayscale + mild contrast stretch around the 128 midpoint. 1 = off. */
    contrast: 1.25,
    /** Drop recognised words with confidence below this (0-100). */
    minWordConfidence: 60,
    /** Suppresses Tesseract's "Invalid resolution 0 dpi" guess. */
    userDefinedDpi: '150',
    /** Tesseract page segmentation. AUTO = fully automatic layout,
     *  which copes with headers and columns on real pages. */
    pageSegmentationMode: PSM.AUTO,
    /** Quarter turns clockwise tried per scan, in trial order. The
     *  first read whose mean word confidence reaches
     *  orientationMinMeanConfidence wins; otherwise the best mean is
     *  kept. The winning turn is remembered for the session and tried
     *  first on later scans. */
    orientationCandidates: [0, 1, 3, 2],
    /** Mean confidence (0-100) across every recognised word that lets
     *  an orientation win outright. Upright pages read ~90; a sideways
     *  page misreads as flipped garbage averaging ~40. */
    orientationMinMeanConfidence: 70,
  },

  tracking: {
    /** Width of the copy fed to the hand landmarker, px. Bigger inputs
     *  lock onto hands that are small in the frame. */
    inputWidthPx: 960,
    /** One hand is all pointing needs. */
    numHands: 1,
    /** Scan is blocked while a hand was seen within this many ms.
     *  Generous, because detection flickers at the edge of range. */
    presenceHoldMs: 800,
    /** Palm detection confidence needed to lock onto a hand (0-1).
     *  Default is 0.5; lower locks onto harder, smaller hands. */
    minHandDetectionConfidence: 0.35,
    /** Tracking confidence below which palm detection re-triggers (0-1).
     *  Default is 0.5; lower holds the lock through weaker frames. */
    minTrackingConfidence: 0.4,
    /** Consecutive inference failures before swapping to the CPU
     *  delegate. GPU failures usually surface at inference, not at
     *  creation. */
    cpuFallbackAfterErrors: 10,
  },

  pointing: {
    /** Dwell time to commit a word, ms (tunable range 400-900). */
    dwellMs: 500,
    /** No commit while raw fingertip speed is above this, px/s. */
    maxSpeedPxPerSec: 150,
    /** Speed limits are defined at this frame width and scaled to the
     *  real camera width, so pointing behaves the same at any resolution. */
    speedRefWidthPx: 1280,
    /** Raw speed is measured as displacement over this window, ms, so
     *  single-frame jitter cannot block a commit. */
    speedWindowMs: 100,
    /** The word's bottom edge may be at most this many median word heights
     *  above the fingertip to count as pointed at. */
    maxDistanceHeights: 2.5,
    /** The fingertip may be at most this many median word heights below a
     *  word's bottom edge for that word to be considered. */
    belowToleranceHeights: 0.35,
    /** Margin, in median word heights, that the fingertip may wander from
     *  the active word without losing it — stops flicker between neighbours. */
    hysteresisMarginHeights: 0.6,
    /** Per-frame smoothing of the displayed fingertip (0-1, higher =
     *  snappier). Speed is always measured on the raw signal. */
    displaySmoothing: 0.5,
    /** Stillness before a definition/translation request, ms, counted
     *  from the start of the dwell (1500-2000). */
    stillMs: 1800,
    /** Samples within this many median word heights of their mean
     *  count as still; a wider spread restarts the stillness window. */
    stillRadiusHeights: 0.5,
  },

  explain: {
    /** Give up on a definition request after this, ms. */
    timeoutMs: 12000,
  },

  speech: {
    /** Utterance rate multiplier. */
    rate: 1.0,
  },

  overlay: {
    /** Word-box stroke width in on-screen CSS px (scaled to camera px). */
    strokeWidthPx: 2,
    /** Debug label font size as a fraction of word-box height. */
    debugFontRatio: 0.5,
    /** Dwell-progress ring radius in median word heights. */
    dwellRingHeights: 1.2,
    /** Debug status line font = canvas width / this divisor. */
    debugInfoFontDivisor: 56,
  },

  debug: {
    /** Max on-screen width of the processed-frame preview, CSS px. */
    previewMaxWidthPx: 480,
  },
} as const;
