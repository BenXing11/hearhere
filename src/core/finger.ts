/**
 * Finger-only pointing: the scanned page is the background, so anything that
 * differs from it is the hand. Works when only the index fingertip is inside
 * the camera frame, which is exactly where MediaPipe's palm-based landmarker
 * gives up.
 *
 * Everything here is pure typed-array work. No DOM, no worker, no config
 * import: the worker gets its parameters in the init message and the tests
 * pass their own.
 */

/** Tunables used by the finger tracker. Pixel values are processing-frame px. */
export interface FingerParams {
  /** Chroma difference (0-510) that marks a pixel as hand rather than page. */
  chromaThreshold: number;
  /** Luma difference that, with a small chroma shift, marks a pale hand. */
  shadowThreshold: number;
  /** Smallest hand component, as a fraction of the processing frame. */
  minAreaFraction: number;
  /** How far up from the bottom edge counts as entering the frame. */
  edgeBandFraction: number;
  /** Above this much foreground the page is assumed to have moved. */
  maxAreaFraction: number;
  /** Minimum width of the topmost run used as the fingertip, px. */
  tipRunPx: number;
  /** Mean per-channel difference that still counts as a still view (0-255). */
  stabilityMeanThreshold: number;
  /** Fraction of pixels allowed to change before the view is unstable. */
  stabilityChangedFraction: number;
  /** Per-pixel difference that counts as changed during a stability check. */
  stabilityPixelThreshold: number;
}

export interface FingerLocation {
  present: boolean;
  /** Fingertip in processing-frame pixels. */
  x: number;
  y: number;
  /** The view changed too much: the page probably moved or the light shifted. */
  unstable: boolean;
  /** Foreground area in processing-frame pixels. */
  area: number;
}

export interface StabilityResult {
  stable: boolean;
  /** Mean per-channel difference, 0-255. */
  mean: number;
  /** Fraction of pixels above the per-pixel threshold. */
  changed: number;
}

interface Component {
  id: number;
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Pixels touching the bottom entry band. */
  bottomContact: number;
}

interface Labelled {
  labels: Int32Array;
  comps: Component[];
}

const NO_HAND: FingerLocation = { present: false, x: 0, y: 0, unstable: false, area: 0 };

/**
 * Estimate per-channel gain from the top of the frame, where the hand does not
 * usually reach. This compensates for auto-exposure and white-balance drift
 * without letting a large hand bias the estimate.
 */
function channelGains(
  current: Uint8ClampedArray,
  reference: Uint8ClampedArray,
  width: number,
  height: number,
): [number, number, number] {
  const bins = 160; // ratios 0.5 .. 2.1, 0.01 each
  const hist = [new Uint32Array(bins), new Uint32Array(bins), new Uint32Array(bins)];
  const counts = [0, 0, 0];
  const top = Math.max(1, Math.floor(height * 0.6));

  for (let y = 0; y < top; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      const refLuma = 0.299 * reference[i] + 0.587 * reference[i + 1] + 0.114 * reference[i + 2];
      if (refLuma < 45 || refLuma > 252) continue;
      for (let c = 0; c < 3; c++) {
        const cv = current[i + c];
        if (cv < 30) continue;
        // Gain that maps the current frame back onto the reference.
        const ratio = reference[i + c] / cv;
        if (ratio < 0.5 || ratio > 2.1) continue;
        const bin = Math.min(bins - 1, Math.floor((ratio - 0.5) * 100));
        hist[c][bin] += 1;
        counts[c] += 1;
      }
    }
  }

  const gains: [number, number, number] = [1, 1, 1];
  for (let c = 0; c < 3; c++) {
    const count = counts[c];
    if (count < 120) continue;
    const half = count / 2;
    let seen = 0;
    for (let bin = 0; bin < bins; bin++) {
      seen += hist[c][bin];
      if (seen >= half) {
        gains[c] = Math.min(1.4, Math.max(0.7, 0.5 + (bin + 0.5) / 100));
        break;
      }
    }
  }
  return gains;
}

/**
 * Build a foreground mask by comparing normalised colour and chroma. A neutral
 * shadow darkens the page but keeps its chroma, so it is rejected; skin shifts
 * both luma and chroma.
 */
export function buildForegroundMask(
  current: Uint8ClampedArray,
  reference: Uint8ClampedArray,
  width: number,
  height: number,
  params: FingerParams,
): { mask: Uint8Array; foreground: number } {
  const [gr, gg, gb] = channelGains(current, reference, width, height);
  const mask = new Uint8Array(width * height);
  let foreground = 0;

  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    const r = Math.min(255, current[p] * gr);
    const g = Math.min(255, current[p + 1] * gg);
    const b = Math.min(255, current[p + 2] * gb);
    const rr = reference[p];
    const rg = reference[p + 1];
    const rb = reference[p + 2];

    const sum = r + g + b;
    const refSum = rr + rg + rb;
    let chroma = 0;
    if (sum > 12 && refSum > 12) {
      chroma =
        (Math.abs(r / sum - rr / refSum) +
          Math.abs(g / sum - rg / refSum) +
          Math.abs(b / sum - rb / refSum)) *
        255;
    }

    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const refLuma = 0.299 * rr + 0.587 * rg + 0.114 * rb;
    const lumaDelta = Math.abs(luma - refLuma);

    const max = Math.max(r, g, b);
    const refMax = Math.max(rr, rg, rb);
    const sat = max > 0 ? (max - Math.min(r, g, b)) / max : 0;
    const refSat = refMax > 0 ? (refMax - Math.min(rr, rg, rb)) / refMax : 0;

    if (
      chroma > params.chromaThreshold ||
      (lumaDelta > params.shadowThreshold &&
        (chroma > params.chromaThreshold * 0.35 || Math.abs(sat - refSat) > 0.06))
    ) {
      mask[i] = 1;
      foreground += 1;
    }
  }

  return { mask, foreground };
}

/** Majority filter: removes speckle while keeping the body of a finger. */
function cleanMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          count += mask[yy * width + xx];
        }
      }
      if (count >= 4) out[y * width + x] = 1;
    }
  }
  return out;
}

/** Label 8-connected foreground components and collect their bounds. */
function labelComponents(
  mask: Uint8Array,
  width: number,
  height: number,
  edgeBand: number,
): Labelled {
  const labels = new Int32Array(mask.length).fill(-1);
  const stack = new Int32Array(mask.length);
  const comps: Component[] = [];
  let next = 0;

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start] !== -1) continue;
    const id = next++;
    const comp: Component = {
      id,
      area: 0,
      minX: width,
      minY: height,
      maxX: -1,
      maxY: -1,
      bottomContact: 0,
    };
    let top = 0;
    stack[top++] = start;
    labels[start] = id;

    while (top > 0) {
      const index = stack[--top];
      const x = index % width;
      const y = (index - x) / width;
      comp.area += 1;
      if (x < comp.minX) comp.minX = x;
      if (x > comp.maxX) comp.maxX = x;
      if (y < comp.minY) comp.minY = y;
      if (y > comp.maxY) comp.maxY = y;
      if (y >= height - edgeBand) comp.bottomContact += 1;

      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const ni = yy * width + xx;
          if (mask[ni] && labels[ni] === -1) {
            labels[ni] = id;
            stack[top++] = ni;
          }
        }
      }
    }

    comps.push(comp);
  }

  return { labels, comps };
}

/** Distance from the previous tip to a component's bounding box. */
function distanceToComponent(comp: Component, x: number, y: number): number {
  const cx = Math.min(comp.maxX, Math.max(comp.minX, x));
  const cy = Math.min(comp.maxY, Math.max(comp.minY, y));
  return Math.hypot(x - cx, y - cy);
}

/**
 * The fingertip is the centre of the topmost wide-enough run of the chosen
 * component. Skipping narrow runs ignores a stray one-pixel speck at the top.
 */
function extractTip(
  labels: Int32Array,
  id: number,
  width: number,
  minRun: number,
  minY: number,
  maxY: number,
): { x: number; y: number } | null {
  const limit = Math.min(maxY, minY + 10);
  for (let y = minY; y <= limit; y++) {
    let bestStart = -1;
    let bestLen = 0;
    let runStart = -1;
    for (let x = 0; x <= width; x++) {
      const on = x < width && labels[y * width + x] === id;
      if (on && runStart < 0) runStart = x;
      if (!on && runStart >= 0) {
        const len = x - runStart;
        if (len > bestLen) {
          bestLen = len;
          bestStart = runStart;
        }
        runStart = -1;
      }
    }
    if (bestLen >= minRun) {
      return { x: bestStart + bestLen / 2, y: y + 0.5 };
    }
  }
  return null;
}

/**
 * Locate the fingertip in one frame. `previous` is the last accepted tip in
 * processing-frame pixels; it keeps the tracker on the same hand when more
 * than one foreground blob is present.
 */
export function locateFingertip(
  current: Uint8ClampedArray,
  reference: Uint8ClampedArray,
  width: number,
  height: number,
  params: FingerParams,
  previous: { x: number; y: number } | null = null,
): FingerLocation {
  const total = width * height;
  if (current.length < total * 4 || reference.length < total * 4) return NO_HAND;

  const { mask, foreground } = buildForegroundMask(current, reference, width, height, params);
  if (foreground / total > params.maxAreaFraction) {
    return { present: false, x: 0, y: 0, unstable: true, area: foreground };
  }
  if (foreground === 0) return NO_HAND;

  const cleaned = cleanMask(mask, width, height);
  const edgeBand = Math.max(1, Math.round(height * params.edgeBandFraction));
  const { labels, comps } = labelComponents(cleaned, width, height, edgeBand);
  const minArea = Math.max(24, Math.round(total * params.minAreaFraction));
  const candidates = comps.filter((comp) => comp.area >= minArea);
  if (candidates.length === 0) return NO_HAND;

  // A hand entering the frame touches the bottom edge; if one is visible and
  // fully inside, fall back to the largest component.
  const bottom = candidates.filter((comp) => comp.bottomContact > 0);
  const pool = bottom.length > 0 ? bottom : candidates;

  let chosen = pool[0];
  if (previous) {
    let best = Number.POSITIVE_INFINITY;
    for (const comp of pool) {
      const distance = distanceToComponent(comp, previous.x, previous.y);
      if (distance < best) {
        best = distance;
        chosen = comp;
      }
    }
  } else {
    for (const comp of pool) {
      if (comp.area > chosen.area) chosen = comp;
    }
  }

  const tip = extractTip(labels, chosen.id, width, params.tipRunPx, chosen.minY, chosen.maxY);
  if (!tip) return NO_HAND;

  return { present: true, x: tip.x, y: tip.y, unstable: false, area: chosen.area };
}

/** Compare two frames for the pre-scan "page and hand are still" check. */
export function compareFrames(
  first: Uint8ClampedArray,
  second: Uint8ClampedArray,
  width: number,
  height: number,
  params: FingerParams,
): StabilityResult {
  const total = width * height;
  if (first.length < total * 4 || second.length < total * 4) {
    return { stable: false, mean: 255, changed: 1 };
  }

  const [gr, gg, gb] = channelGains(second, first, width, height);
  let sum = 0;
  let changed = 0;

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const dr = Math.abs(second[p] * gr - first[p]);
    const dg = Math.abs(second[p + 1] * gg - first[p + 1]);
    const db = Math.abs(second[p + 2] * gb - first[p + 2]);
    const diff = (dr + dg + db) / 3;
    sum += diff;
    if (diff > params.stabilityPixelThreshold) changed += 1;
  }

  const mean = sum / total;
  const fraction = changed / total;
  return {
    stable: mean <= params.stabilityMeanThreshold && fraction <= params.stabilityChangedFraction,
    mean,
    changed: fraction,
  };
}
