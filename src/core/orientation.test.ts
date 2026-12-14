import { describe, expect, it } from 'vitest';
import {
  bestOrientationIndex,
  orientationOrder,
  rotatedBoxFromSource,
  rotatedSize,
  sourceBoxFromRotated,
  type Box,
} from './orientation';

/** Source image for every test: 200 wide, 100 tall. */
const W = 200;
const H = 100;

describe('rotatedSize', () => {
  it('keeps dimensions on even turns', () => {
    expect(rotatedSize(W, H, 0)).toEqual({ w: W, h: H });
    expect(rotatedSize(W, H, 2)).toEqual({ w: W, h: H });
    expect(rotatedSize(W, H, 4)).toEqual({ w: W, h: H });
  });

  it('swaps dimensions on odd turns', () => {
    expect(rotatedSize(W, H, 1)).toEqual({ w: H, h: W });
    expect(rotatedSize(W, H, 3)).toEqual({ w: H, h: W });
    expect(rotatedSize(W, H, 5)).toEqual({ w: H, h: W }); // 5 ≡ 1
    expect(rotatedSize(W, H, -1)).toEqual({ w: H, h: W }); // -1 ≡ 3
  });
});

describe('quarter-turn box math', () => {
  const box: Box = { x: 10, y: 20, w: 30, h: 40 };

  it('maps a known box correctly for every turn', () => {
    expect(rotatedBoxFromSource(box, W, H, 0)).toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(rotatedBoxFromSource(box, W, H, 1)).toEqual({ x: 40, y: 10, w: 40, h: 30 });
    expect(rotatedBoxFromSource(box, W, H, 2)).toEqual({ x: 160, y: 40, w: 30, h: 40 });
    expect(rotatedBoxFromSource(box, W, H, 3)).toEqual({ x: 20, y: 160, w: 40, h: 30 });
  });

  it('maps a rotated box back to the source for every turn', () => {
    expect(sourceBoxFromRotated({ x: 40, y: 10, w: 40, h: 30 }, W, H, 1)).toEqual(box);
    expect(sourceBoxFromRotated({ x: 160, y: 40, w: 30, h: 40 }, W, H, 2)).toEqual(box);
    expect(sourceBoxFromRotated({ x: 20, y: 160, w: 40, h: 30 }, W, H, 3)).toEqual(box);
  });

  it('round-trips source → rotated → source for every turn', () => {
    for (let k = 0; k < 4; k += 1) {
      const rotated = rotatedBoxFromSource(box, W, H, k);
      expect(sourceBoxFromRotated(rotated, W, H, k)).toEqual(box);
    }
  });

  it('round-trips rotated → source → rotated for every turn', () => {
    const seen: Box = { x: 55, y: 5, w: 25, h: 15 }; // measured on the rotated image
    for (let k = 0; k < 4; k += 1) {
      const source = sourceBoxFromRotated(seen, W, H, k);
      expect(rotatedBoxFromSource(source, W, H, k)).toEqual(seen);
    }
  });

  it('keeps every in-image box inside the rotated image', () => {
    const samples: Box[] = [
      { x: 0, y: 0, w: 1, h: 1 }, // top-left corner
      { x: W - 1, y: 0, w: 1, h: 1 }, // top-right corner
      { x: 0, y: H - 1, w: 1, h: 1 }, // bottom-left corner
      { x: W - 1, y: H - 1, w: 1, h: 1 }, // bottom-right corner
      { x: 73, y: 41, w: 60, h: 33 },
      box,
    ];
    for (let k = 0; k < 4; k += 1) {
      const size = rotatedSize(W, H, k);
      for (const src of samples) {
        const out = rotatedBoxFromSource(src, W, H, k);
        expect(out.x).toBeGreaterThanOrEqual(0);
        expect(out.y).toBeGreaterThanOrEqual(0);
        expect(out.x + out.w).toBeLessThanOrEqual(size.w);
        expect(out.y + out.h).toBeLessThanOrEqual(size.h);
      }
    }
  });

  it('normalises turns outside 0-3', () => {
    expect(rotatedBoxFromSource(box, W, H, 5)).toEqual(rotatedBoxFromSource(box, W, H, 1));
    expect(sourceBoxFromRotated(box, W, H, 6)).toEqual(sourceBoxFromRotated(box, W, H, 2));
  });
});

describe('bestOrientationIndex', () => {
  it('returns -1 when nothing was tried', () => {
    expect(bestOrientationIndex([])).toBe(-1);
  });

  it('picks the highest mean confidence', () => {
    const scores = [
      { quarterTurns: 0, meanConfidence: 42, keptCount: 28 },
      { quarterTurns: 1, meanConfidence: 95, keptCount: 89 },
      { quarterTurns: 3, meanConfidence: 38, keptCount: 26 },
    ];
    expect(bestOrientationIndex(scores)).toBe(1);
  });

  it('breaks ties by trial order', () => {
    const scores = [
      { quarterTurns: 0, meanConfidence: 50, keptCount: 10 },
      { quarterTurns: 1, meanConfidence: 50, keptCount: 99 },
    ];
    expect(bestOrientationIndex(scores)).toBe(0);
  });

  it('falls back to the first try when every read is empty', () => {
    const scores = [
      { quarterTurns: 0, meanConfidence: Number.NEGATIVE_INFINITY, keptCount: 0 },
      { quarterTurns: 1, meanConfidence: Number.NEGATIVE_INFINITY, keptCount: 0 },
    ];
    expect(bestOrientationIndex(scores)).toBe(0);
  });
});

describe('orientationOrder', () => {
  const candidates = [0, 1, 3, 2];

  it('uses the configured order when nothing is remembered', () => {
    expect(orientationOrder(candidates, null)).toEqual([0, 1, 3, 2]);
  });

  it('tries a remembered winner first, keeping every candidate once', () => {
    expect(orientationOrder(candidates, 1)).toEqual([1, 0, 3, 2]);
    expect(orientationOrder(candidates, 2)).toEqual([2, 0, 1, 3]);
  });

  it('prepends a remembered winner that is not in the list', () => {
    expect(orientationOrder([0], 1)).toEqual([1, 0]);
  });
});
