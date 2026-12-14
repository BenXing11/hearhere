/**
 * Pure orientation math for scans. A mounted camera often sees the page
 * sideways; Tesseract then reads sideways text with the wrong direction
 * and returns confident-looking garbage. A scan therefore tries
 * quarter-turn candidates and keeps the best read. Word boxes measured
 * on the rotated image map back to camera-image pixels, which pointing
 * and the overlay work in. No DOM here, so node tests cover all of it.
 */

/** Axis-aligned box in image pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Quarter turns clockwise, folded into 0-3. */
function turn(quarterTurns: number): 0 | 1 | 2 | 3 {
  return (((quarterTurns % 4) + 4) % 4) as 0 | 1 | 2 | 3;
}

/** Size of the image after rotating it quarterTurns clockwise. */
export function rotatedSize(
  srcW: number,
  srcH: number,
  quarterTurns: number,
): { w: number; h: number } {
  return turn(quarterTurns) % 2 === 0 ? { w: srcW, h: srcH } : { w: srcH, h: srcW };
}

/**
 * Where a source box lands after rotating the image clockwise by
 * quarterTurns. A 90° turn swaps width and height.
 */
export function rotatedBoxFromSource(
  box: Box,
  srcW: number,
  srcH: number,
  quarterTurns: number,
): Box {
  switch (turn(quarterTurns)) {
    case 0:
      return { ...box };
    case 1: // x' = srcH - y, y' = x
      return { x: srcH - box.y - box.h, y: box.x, w: box.h, h: box.w };
    case 2: // x' = srcW - x, y' = srcH - y
      return { x: srcW - box.x - box.w, y: srcH - box.y - box.h, w: box.w, h: box.h };
    case 3: // x' = y, y' = srcW - x
      return { x: box.y, y: srcW - box.x - box.w, w: box.h, h: box.w };
  }
}

/**
 * Inverse of rotatedBoxFromSource: a box measured on the rotated
 * image, expressed back in source-image pixels. This is what maps OCR
 * output back to the camera coordinates the rest of the app works in.
 */
export function sourceBoxFromRotated(
  box: Box,
  srcW: number,
  srcH: number,
  quarterTurns: number,
): Box {
  switch (turn(quarterTurns)) {
    case 0:
      return { ...box };
    case 1: // inverse of x' = srcH - y, y' = x
      return { x: box.y, y: srcH - box.x - box.w, w: box.h, h: box.w };
    case 2: // both axes flip
      return { x: srcW - box.x - box.w, y: srcH - box.y - box.h, w: box.w, h: box.h };
    case 3: // inverse of x' = y, y' = srcW - x
      return { x: srcW - box.y - box.h, y: box.x, w: box.h, h: box.w };
  }
}

/** How one orientation's read went. */
export interface OrientationScore {
  /** Quarter turns clockwise that produced this read. */
  quarterTurns: number;
  /** Mean confidence (0-100) across EVERY recognised word, kept or
   *  dropped. Wrong orientations misread the text as flipped garbage
   *  and average far lower (~40) than an upright read (~90). */
  meanConfidence: number;
  /** Words that survived filtering at this orientation. */
  keptCount: number;
}

/**
 * Index of the strongest read: highest mean confidence, ties broken by
 * trial order. -1 when nothing was tried.
 */
export function bestOrientationIndex(scores: OrientationScore[]): number {
  let best = -1;
  for (let i = 0; i < scores.length; i += 1) {
    if (best < 0 || scores[i].meanConfidence > scores[best].meanConfidence) best = i;
  }
  return best;
}

/**
 * Trial order for a scan: a remembered winner goes first (a fixed
 * camera mount keeps winning with it), then the rest in configured
 * order, with no duplicates.
 */
export function orientationOrder(candidates: readonly number[], remembered: number | null): number[] {
  if (remembered === null) return [...candidates];
  return [remembered, ...candidates.filter((c) => c !== remembered)];
}
