import type { FingertipSample, WordRecord } from './types';

/**
 * Pure line-sweep detector: a steady left-to-right sweep of the fingertip
 * underneath one printed line asks for the whole line to be read aloud.
 * No DOM and no timers — time arrives on the samples, so tests feed
 * synthetic time. The rules come from AGENTS.md.
 */

export interface LineSweepParams {
  /** Sweep must cover at least this fraction of the line's width. */
  minLineFraction: number;
  /** ...and at least this many median word heights of rightward travel. */
  minTravelHeights: number;
  /** How long one sweep attempt may take before it is abandoned, ms. */
  maxDurationMs: number;
  /** A gap between samples longer than this breaks the sweep, ms. */
  maxGapMs: number;
  /** The fingertip may overlap the line's bottom edge by this much. */
  aboveToleranceHeights: number;
  /** The fingertip may sit this far below the line's bottom edge. */
  bandBelowHeights: number;
  /** Extra horizontal reach beyond the line's left and right ends. */
  sideMarginHeights: number;
  /** Maximum vertical drift allowed during one sweep. */
  maxDriftHeights: number;
  /** Rightward travel before the sweep direction counts. */
  startJitterHeights: number;
  /** Backtracking further than this starts a fresh sweep. */
  reversalHeights: number;
  /** How long the fingertip must leave a fired line's band to re-arm it. */
  rearmMs: number;
}

/** One in-progress rightward sweep under a single OCR line. */
export interface LineSweepAttempt {
  lineId: number;
  /** Time and x where this attempt started. */
  startT: number;
  startX: number;
  /** Time of the latest sample in the attempt. */
  lastT: number;
  /** Fingertip y when the attempt started; used for vertical drift. */
  startY: number;
  /** Furthest-right x reached during the attempt. */
  extentX: number;
}

export interface LineSweepState {
  attempt: LineSweepAttempt | null;
  /** A line that fired, locked until the fingertip leaves its band. */
  lockedLineId: number | null;
  /** When the fingertip first left the locked line's band, ms. */
  outOfBandSince: number | null;
}

export interface LineSweepOutcome {
  state: LineSweepState;
  /** Line to read now, or null. */
  triggeredLineId: number | null;
}

interface LineInfo {
  id: number;
  left: number;
  right: number;
  /** Median bottom edge of the line's word boxes, camera px. */
  bottom: number;
}

export function createLineSweepState(): LineSweepState {
  return { attempt: null, lockedLineId: null, outOfBandSince: null };
}

/** Median word box height, px — the scale sweep tolerances use. */
function medianWordHeight(words: WordRecord[]): number {
  if (words.length === 0) return 0;
  const heights = words.map((w) => w.box.h).sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)];
}

/** A line's horizontal extent and median bottom edge. */
function collectLines(words: WordRecord[]): LineInfo[] {
  const byId = new Map<number, { left: number; right: number; bottoms: number[] }>();
  for (const word of words) {
    let line = byId.get(word.lineId);
    if (!line) {
      line = { left: Number.POSITIVE_INFINITY, right: Number.NEGATIVE_INFINITY, bottoms: [] };
      byId.set(word.lineId, line);
    }
    if (word.box.x < line.left) line.left = word.box.x;
    const right = word.box.x + word.box.w;
    if (right > line.right) line.right = right;
    line.bottoms.push(word.box.y + word.box.h);
  }
  const lines: LineInfo[] = [];
  for (const [id, line] of byId) {
    line.bottoms.sort((a, b) => a - b);
    lines.push({
      id,
      left: line.left,
      right: line.right,
      bottom: line.bottoms[Math.floor(line.bottoms.length / 2)],
    });
  }
  return lines;
}

/**
 * The line whose band the fingertip is under: horizontally within the line
 * (plus side margin), vertically between just above its bottom edge and the
 * allowed distance below it. Nearest bottom edge wins if bands overlap.
 */
function findLineUnder(
  lines: LineInfo[],
  x: number,
  y: number,
  medH: number,
  params: LineSweepParams,
): LineInfo | null {
  const side = params.sideMarginHeights * medH;
  const above = params.aboveToleranceHeights * medH;
  const below = params.bandBelowHeights * medH;
  let best: LineInfo | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (x < line.left - side || x > line.right + side) continue;
    if (y < line.bottom - above || y > line.bottom + below) continue;
    const distance = Math.abs(y - line.bottom);
    if (distance < bestDistance) {
      best = line;
      bestDistance = distance;
    }
  }
  return best;
}

function startAttempt(lineId: number, sample: FingertipSample): LineSweepAttempt {
  return {
    lineId,
    startT: sample.t,
    startX: sample.x,
    lastT: sample.t,
    startY: sample.y,
    extentX: sample.x,
  };
}

function noTrigger(state: LineSweepState): LineSweepOutcome {
  return { state, triggeredLineId: null };
}

/**
 * Advance the sweep detector by one raw fingertip sample. Emits a line id
 * once per contact when a rightward sweep under that line crosses the
 * required distance; leftward sweeps and reversals never trigger.
 */
export function advanceLineSweep(
  prev: LineSweepState,
  sample: FingertipSample,
  words: WordRecord[],
  params: LineSweepParams,
): LineSweepOutcome {
  // Hand loss clears everything, including a fired-line lock.
  if (!sample.present) {
    return noTrigger({ ...createLineSweepState() });
  }

  const medH = medianWordHeight(words);
  if (medH <= 0) return noTrigger({ ...createLineSweepState() });

  const lines = collectLines(words);
  const line = findLineUnder(lines, sample.x, sample.y, medH, params);

  // A fired line stays locked until the fingertip has been out of its band
  // for rearmMs (so small wobbles cannot replay it), or the hand lifts.
  if (prev.lockedLineId !== null) {
    if (!line) {
      const outSince = prev.outOfBandSince ?? sample.t;
      if (sample.t - outSince >= params.rearmMs) {
        return noTrigger({ ...createLineSweepState() });
      }
      return noTrigger({
        attempt: null,
        lockedLineId: prev.lockedLineId,
        outOfBandSince: outSince,
      });
    }
    if (line.id === prev.lockedLineId) {
      return noTrigger({
        attempt: null,
        lockedLineId: prev.lockedLineId,
        outOfBandSince: null,
      });
    }
    // Moved onto another line: that line can be swept straight away.
  }

  if (!line) return noTrigger({ ...createLineSweepState() });

  const current = prev.attempt;
  const gapLimit = params.maxGapMs;
  const maxDrift = params.maxDriftHeights * medH;
  const reversal = params.reversalHeights * medH;
  const startJitter = params.startJitterHeights * medH;

  const stale =
    current === null ||
    current.lineId !== line.id ||
    sample.t - current.lastT > gapLimit ||
    sample.t - current.startT > params.maxDurationMs ||
    Math.abs(sample.y - current.startY) > maxDrift ||
    sample.x < current.extentX - reversal;

  let attempt: LineSweepAttempt;
  if (current === null || stale) {
    attempt = startAttempt(line.id, sample);
  } else {
    const moved = Math.abs(sample.x - current.startX) >= startJitter;
    attempt = {
      ...current,
      lastT: sample.t,
      // Rightward motion extends the reach; leftward motion is ignored here
      // and handled by the reversal reset above.
      extentX: moved && sample.x > current.extentX ? sample.x : current.extentX,
    };
  }

  const lineWidth = line.right - line.left;
  const required = Math.max(
    params.minTravelHeights * medH,
    params.minLineFraction * lineWidth,
  );
  const travel = attempt.extentX - attempt.startX;

  if (travel >= required) {
    return {
      state: { attempt: null, lockedLineId: line.id, outOfBandSince: null },
      triggeredLineId: line.id,
    };
  }

  return noTrigger({ attempt, lockedLineId: null, outOfBandSince: null });
}

/** Indices of one line's words in reading order (left to right). */
export function lineWordIndices(words: WordRecord[], lineId: number): number[] {
  const indices: number[] = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i].lineId === lineId) indices.push(i);
  }
  indices.sort(
    (a, b) => words[a].box.x - words[b].box.x || words[a].box.y - words[b].box.y,
  );
  return indices;
}
