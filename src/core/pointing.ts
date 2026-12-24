import type { FingertipSample, PointingFrame, WordRecord } from './types';

/**
 * Pure pointing logic: which word the fingertip means, how still the
 * finger is, when a dwell has lasted long enough to commit — and, once
 * a word is spoken, when stillness has lasted long enough to ask for a
 * definition. No DOM and no timers — time arrives on the samples, so
 * tests feed synthetic time. The rules come from AGENTS.md.
 */

/** Tunables supplied by the caller (config in main, literals in tests). */
export interface PointingParams {
  /** Dwell time to commit the first word, ms. */
  dwellMs: number;
  /** Shorter dwell for the next words on the same line once a word has
   *  been committed and the fingertip glides gently along that line, ms. */
  glideDwellMs: number;
  /** How long without an active word before the glide dwell disarms, ms. */
  glideLeaveMs: number;
  /** Raw speed limit, px/s, defined at `speedRefWidthPx`. */
  maxSpeedPxPerSec: number;
  /** The frame width the speed limit is defined at. */
  speedRefWidthPx: number;
  /** Window the raw speed is measured over, ms. */
  speedWindowMs: number;
  /** The word's bottom edge may be at most this many median word heights
   *  above the fingertip to count as pointed at. */
  maxDistanceHeights: number;
  /** The fingertip may be at most this many median word heights below a
   *  word's bottom edge for that word to be considered. */
  belowToleranceHeights: number;
  /** Margin, in median word heights, the fingertip may wander from the
   *  active word without losing it — stops flicker between neighbours. */
  hysteresisMarginHeights: number;
  /** Per-frame smoothing of the displayed fingertip (0-1). */
  displaySmoothing: number;
  /** Stillness after the dwell starts that asks for a definition, ms. */
  stillMs: number;
  /** Samples within this many median word heights of their mean count
   *  as still; a wider spread restarts the stillness window. */
  stillRadiusHeights: number;
}

export type PointingEvent =
  | { type: 'commit'; index: number }
  | { type: 'define'; index: number }
  | { type: 'lost' };

export interface PointingState {
  /** Index of the hovered word, or null. */
  activeIndex: number | null;
  /** Index of the committed word while the fingertip stays on it. */
  committedIndex: number | null;
  /** When the dwell on the active word started, ms, or null. */
  dwellStart: number | null;
  /** Raw samples inside the speed window. */
  samples: FingertipSample[];
  /** Smoothed fingertip for display; speed always uses the raw signal. */
  displayX: number | null;
  displayY: number | null;
  /** When the stillness window started, ms, or null. */
  stillSince: number | null;
  /** Samples inside the stillness window. */
  stillTrail: FingertipSample[];
  /** A definition has already been requested for this engagement. */
  defineFired: boolean;
  /** Line id (OCR line) of the word that armed glide reading, or null when off. */
  glideLine: number | null;
  /** When the fingertip last had no active word while glide was armed. */
  glideGapSince: number | null;
}

export interface PointingOutcome {
  state: PointingState;
  frame: PointingFrame;
  events: PointingEvent[];
}

export function createPointingState(): PointingState {
  return {
    activeIndex: null,
    committedIndex: null,
    dwellStart: null,
    samples: [],
    displayX: null,
    displayY: null,
    stillSince: null,
    stillTrail: [],
    defineFired: false,
    glideLine: null,
    glideGapSince: null,
  };
}

/** Median word box height, px — the scale pointing tolerances use. */
export function medianWordHeight(words: WordRecord[]): number {
  if (words.length === 0) return 0;
  const heights = words.map((w) => w.box.h).sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)];
}

/**
 * Advance the pointing state machine by one raw sample.
 * Selection: the word whose horizontal span contains the fingertip x and
 * whose bottom edge is nearest above the fingertip, within a small
 * tolerance and a maximum distance, with hysteresis against flicker.
 * Dwell: at low speed it commits; it resets when the target word changes
 * or the finger moves fast. A spoken word is not repeated until the
 * fingertip has left it. After a commit, gently moving to another word on
 * the same line uses the shorter glide dwell; fast movement, a different
 * line or a long gap without any word disarms it. After a commit, staying
 * still (judged by the spread of the samples since the dwell began) asks
 * for a definition, once per engagement. Hand loss clears everything but
 * never cancels speech — that decision belongs to the caller.
 */
export function advancePointing(
  prev: PointingState,
  sample: FingertipSample,
  words: WordRecord[],
  frameWidth: number,
  params: PointingParams,
): PointingOutcome {
  const events: PointingEvent[] = [];
  const medH = medianWordHeight(words);

  if (!sample.present) {
    // Hand lost: clear the highlight, reset the dwell, drop the speed
    // window so the hand's return is not read as a jump.
    if (prev.activeIndex !== null || prev.committedIndex !== null) {
      events.push({ type: 'lost' });
    }
    const cleared: PointingState = {
      activeIndex: null,
      committedIndex: null,
      dwellStart: null,
      samples: [],
      displayX: null,
      displayY: null,
      stillSince: null,
      stillTrail: [],
      defineFired: false,
      glideLine: null,
      glideGapSince: null,
    };
    return {
      state: cleared,
      frame: {
        displayX: null,
        displayY: null,
        speed: 0,
        dwellProgress: 0,
        activeIndex: null,
        committedIndex: null,
        medianWordHeight: medH,
      },
      events,
    };
  }

  // Raw speed: net displacement over the window, so single-frame jitter
  // cancels out while a real sweep shows up loud and clear.
  const samples = [...prev.samples, sample].filter(
    (s) => sample.t - s.t <= params.speedWindowMs,
  );
  const first = samples[0];
  let speed = 0;
  if (samples.length >= 2 && sample.t > first.t) {
    const seconds = (sample.t - first.t) / 1000;
    speed = Math.hypot(sample.x - first.x, sample.y - first.y) / seconds;
  }
  // The limit is defined at the reference width and scaled to the camera.
  const maxSpeed = params.maxSpeedPxPerSec * (frameWidth / params.speedRefWidthPx);

  // The displayed fingertip is smoothed; the gate above is not.
  const a = params.displaySmoothing;
  const displayX =
    prev.displayX === null ? sample.x : prev.displayX + (sample.x - prev.displayX) * a;
  const displayY =
    prev.displayY === null ? sample.y : prev.displayY + (sample.y - prev.displayY) * a;

  const activeIndex = selectWordIndex(words, sample.x, sample.y, medH, params, prev.activeIndex);
  const activeWord = activeIndex === null ? null : words[activeIndex];

  // Leaving the committed word re-arms it for a future re-commit.
  let committedIndex = prev.committedIndex;
  if (committedIndex !== null && activeIndex !== committedIndex) committedIndex = null;

  // Glide reading: once a word has been committed, gently moving to other
  // words on the same line commits sooner. Fast movement, a word on another
  // line, or too long without any word disarms it.
  let glideLine = prev.glideLine;
  let glideGapSince = prev.glideGapSince;
  if (glideLine !== null) {
    if (speed > maxSpeed) {
      glideLine = null;
      glideGapSince = null;
    } else if (activeWord === null) {
      if (glideGapSince === null) glideGapSince = sample.t;
      else if (sample.t - glideGapSince > params.glideLeaveMs) {
        glideLine = null;
        glideGapSince = null;
      }
    } else if (activeWord.lineId !== glideLine) {
      glideLine = null;
      glideGapSince = null;
    } else {
      glideGapSince = null;
    }
  }

  // New target (or none): the dwell resets.
  let dwellStart = prev.dwellStart;
  if (activeIndex !== prev.activeIndex) {
    dwellStart = activeIndex === null ? null : sample.t;
  }

  // The stillness window follows the dwell: it starts when the word is
  // acquired, survives the commit, and restarts on fast movement or a
  // new word. Only samples within stillMs are kept.
  let stillSince = prev.stillSince;
  let stillTrail = prev.stillTrail;
  let defineFired = prev.defineFired;
  if (activeIndex === null) {
    stillSince = null;
    stillTrail = [];
    defineFired = false;
  } else if (activeIndex !== prev.activeIndex) {
    stillSince = sample.t;
    stillTrail = [sample];
    defineFired = false;
  } else {
    stillTrail = [...stillTrail, sample].filter((s) => sample.t - s.t <= params.stillMs);
  }

  let dwellProgress = 0;
  if (activeIndex === null) {
    dwellStart = null;
  } else if (committedIndex === activeIndex) {
    // Spoken, and the fingertip never left: hold the fill, no re-dwell.
    dwellStart = null;
  } else if (speed > maxSpeed) {
    // Moving too fast: the dwell resets, and so does stillness.
    dwellStart = sample.t;
    stillSince = sample.t;
    stillTrail = [sample];
  } else if (dwellStart !== null) {
    const glideOn =
      glideLine !== null && activeWord !== null && activeWord.lineId === glideLine;
    const neededDwell = glideOn ? params.glideDwellMs : params.dwellMs;
    dwellProgress = Math.min(1, (sample.t - dwellStart) / neededDwell);
    if (dwellProgress >= 1) {
      events.push({ type: 'commit', index: activeIndex });
      committedIndex = activeIndex;
      dwellStart = null;
      // This word now anchors glide reading for the rest of its line.
      glideLine = activeWord?.lineId ?? null;
      glideGapSince = null;
    }
  }

  // Definition stage: the word has been spoken; if the samples since
  // the dwell began all sit within a small radius of their mean, and
  // the window has spanned stillMs, ask for an explanation — once.
  if (
    activeIndex !== null &&
    committedIndex === activeIndex &&
    !defineFired &&
    stillSince !== null &&
    sample.t - stillSince >= params.stillMs
  ) {
    let meanX = 0;
    let meanY = 0;
    for (const p of stillTrail) {
      meanX += p.x;
      meanY += p.y;
    }
    meanX /= stillTrail.length;
    meanY /= stillTrail.length;
    const radius = params.stillRadiusHeights * medH;
    const still = stillTrail.every(
      (p) => Math.hypot(p.x - meanX, p.y - meanY) <= radius,
    );
    if (still) {
      events.push({ type: 'define', index: activeIndex });
      defineFired = true;
    } else {
      // Spread too wide: the stillness clock restarts from here.
      stillSince = sample.t;
      stillTrail = [sample];
    }
  }

  return {
    state: {
      activeIndex,
      committedIndex,
      dwellStart,
      samples,
      displayX,
      displayY,
      stillSince,
      stillTrail,
      defineFired,
      glideLine,
      glideGapSince,
    },
    frame: {
      displayX,
      displayY,
      speed,
      dwellProgress,
      activeIndex,
      committedIndex,
      medianWordHeight: medH,
    },
    events,
  };
}

/**
 * Pick the word under the fingertip, keeping the current one while the
 * fingertip only jitters around a neighbour's edge.
 */
function selectWordIndex(
  words: WordRecord[],
  fx: number,
  fy: number,
  medH: number,
  params: PointingParams,
  prevIndex: number | null,
): number | null {
  const margin = params.hysteresisMarginHeights * medH;
  const current = prevIndex === null ? undefined : words[prevIndex];
  if (current) {
    const bottom = current.box.y + current.box.h;
    const withinSpan =
      fx >= current.box.x - margin && fx <= current.box.x + current.box.w + margin;
    const withinVertical =
      fy >= bottom - margin && fy <= bottom + params.belowToleranceHeights * medH + margin;
    if (withinSpan && withinVertical) return prevIndex;
  }

  // Fresh selection: the span contains the fingertip x, and the bottom
  // edge is nearest above the fingertip, within tolerance and range.
  const tolerance = params.belowToleranceHeights * medH;
  const maxDistance = params.maxDistanceHeights * medH;
  let best: number | null = null;
  let bestBottom = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (fx < word.box.x || fx > word.box.x + word.box.w) continue;
    const bottom = word.box.y + word.box.h;
    if (bottom > fy + tolerance) continue; // bottom is below the fingertip
    if (fy - bottom > maxDistance) continue; // bottom is too far above
    if (bottom > bestBottom) {
      best = i;
      bestBottom = bottom;
    }
  }
  return best;
}
