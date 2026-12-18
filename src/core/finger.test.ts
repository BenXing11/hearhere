import { describe, expect, it } from 'vitest';

import {
  compareFrames,
  locateFingertip,
  type FingerParams,
} from './finger';

const W = 200;
const H = 200;

const params: FingerParams = {
  chromaThreshold: 10,
  shadowThreshold: 22,
  minAreaFraction: 0.004,
  edgeBandFraction: 0.08,
  maxAreaFraction: 0.45,
  tipRunPx: 3,
  stabilityMeanThreshold: 5,
  stabilityChangedFraction: 0.03,
  stabilityPixelThreshold: 18,
};

type Rgba = [number, number, number, number];

const PAPER: Rgba = [230, 230, 230, 255];
const SKIN: Rgba = [190, 140, 110, 255];
const SHADOW: Rgba = [185, 185, 185, 255];

function frame(color: Rgba = PAPER): Uint8ClampedArray {
  const data = new Uint8ClampedArray(W * H * 4);
  fill(data, 0, 0, W, H, color);
  return data;
}

function fill(
  data: Uint8ClampedArray,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgba,
): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      data[i] = color[0];
      data[i + 1] = color[1];
      data[i + 2] = color[2];
      data[i + 3] = color[3];
    }
  }
}

function scale(data: Uint8ClampedArray, factor: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = out[i] * factor;
    out[i + 1] = out[i + 1] * factor;
    out[i + 2] = out[i + 2] * factor;
  }
  return out;
}

describe('locateFingertip', () => {
  it('reports nothing when the page is unchanged', () => {
    const reference = frame();
    const current = frame();
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(false);
    expect(found.unstable).toBe(false);
  });

  it('finds the top of a finger entering from the bottom edge', () => {
    const reference = frame();
    const current = frame();
    fill(current, 90, 120, 110, H, SKIN);
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(true);
    expect(found.x).toBeCloseTo(100, 0);
    expect(found.y).toBeCloseTo(120.5, 0);
  });

  it('ignores a neutral shadow', () => {
    const reference = frame();
    const current = frame();
    fill(current, 70, 120, 130, H, SHADOW);
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(false);
  });

  it('normalises a global brightness change', () => {
    const reference = frame();
    const current = scale(reference, 0.88);
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(false);
  });

  it('finds a hand fully inside the frame', () => {
    const reference = frame();
    const current = frame();
    fill(current, 80, 70, 120, 130, SKIN);
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(true);
    expect(found.x).toBeCloseTo(100, 0);
    expect(found.y).toBeCloseTo(70.5, 0);
  });

  it('ignores a narrow speck above the fingertip', () => {
    const reference = frame();
    const current = frame();
    fill(current, 90, 120, 110, H, SKIN);
    fill(current, 99, 112, 100, 120, SKIN);
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(true);
    expect(found.y).toBeGreaterThan(118);
    expect(found.y).toBeLessThanOrEqual(120.5);
  });

  it('follows the component nearest the previous fingertip', () => {
    const reference = frame();
    const current = frame();
    fill(current, 20, 150, 45, H, SKIN);
    fill(current, 150, 150, 175, H, SKIN);
    const found = locateFingertip(current, reference, W, H, params, { x: 160, y: 150 });
    expect(found.present).toBe(true);
    expect(found.x).toBeGreaterThan(140);
  });

  it('marks a large colour change as unstable', () => {
    const reference = frame();
    const current = frame([200, 40, 40, 255]);
    const found = locateFingertip(current, reference, W, H, params);
    expect(found.present).toBe(false);
    expect(found.unstable).toBe(true);
  });
});

describe('compareFrames', () => {
  it('accepts two identical frames', () => {
    const first = frame();
    const second = frame();
    expect(compareFrames(first, second, W, H, params).stable).toBe(true);
  });

  it('accepts a uniform exposure change', () => {
    const first = frame();
    const second = scale(first, 0.9);
    expect(compareFrames(first, second, W, H, params).stable).toBe(true);
  });

  it('rejects a frame with a hand in it', () => {
    const first = frame();
    const second = frame();
    fill(second, 80, 120, 120, H, SKIN);
    expect(compareFrames(first, second, W, H, params).stable).toBe(false);
  });
});
