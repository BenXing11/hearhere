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
  },

  finger: {
    /** Width of the downscaled frames compared with the scanned page, px. */
    width: 480,
    /** Chroma difference (0-510) that marks a pixel as hand rather than page. */
    chromaThreshold: 10,
    /** Luma difference that, together with a small chroma shift, marks a
     *  pale hand. Neutral shadows keep their chroma and stay out. */
    shadowThreshold: 22,
    /** Smallest hand component, as a fraction of the processing frame. */
    minAreaFraction: 0.004,
    /** How far up from the bottom edge counts as entering the frame. */
    edgeBandFraction: 0.08,
    /** Above this much foreground the page is assumed to have moved. */
    maxAreaFraction: 0.45,
    /** Minimum width of the topmost run used as the fingertip, px. */
    tipRunPx: 3,
    /** Gap between the two frames compared before a scan, ms. */
    stabilityGapMs: 260,
    /** Width of each frame compared before a scan, px. */
    stabilityWidthPx: 160,
    /** Mean per-channel difference that still counts as a still view (0-255). */
    stabilityMeanThreshold: 5,
    /** Fraction of pixels allowed to change before the view is unstable. */
    stabilityChangedFraction: 0.03,
    /** Per-pixel difference that counts as changed during a stability check. */
    stabilityPixelThreshold: 18,
  },

  pointing: {
    /** Dwell time to commit the first word, ms (tunable range 400-900). */
    dwellMs: 500,
    /** Shorter dwell for the next words on the same line once a word has
     *  been committed and the fingertip glides gently along that line, ms. */
    glideDwellMs: 200,
    /** How long without an active word before glide reading disarms, ms. */
    glideLeaveMs: 600,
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
    /** Dwell-progress ring radius in median word heights. */
    dwellRingHeights: 1.2,
    /** Prototype mode shows every scanned word box this long after a scan. */
    scanFlashMs: 3000,
  },
} as const;
