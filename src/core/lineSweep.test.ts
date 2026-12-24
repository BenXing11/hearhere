import { describe, expect, it } from 'vitest';
import {
  advanceLineSweep,
  createLineSweepState,
  lineWordIndices,
  type LineSweepParams,
  type LineSweepState,
} from './lineSweep';
import type { FingertipSample, WordRecord } from './types';

/* Word boxes are h=20 (median height 20), so heights-based limits are easy:
 * below band 1.2*20 = 24, above tolerance 0.35*20 = 7, side margin 30,
 * max drift 16, reversal 16, min travel height 40.
 * Line 0: x 0..200, bottom 100; width 200 -> required travel 100.
 * Line 1: x 0..200, bottom 200; width 200 -> required travel 100.
 * Line 2: x 0..50,  bottom 300; width 50  -> required travel 40.
 */
const words: WordRecord[] = [
  { text: 'they', box: { x: 0, y: 80, w: 60, h: 20 }, confidence: 90, lineText: 'they leave the cold north', lineId: 0 },
  { text: 'leave', box: { x: 70, y: 80, w: 60, h: 20 }, confidence: 90, lineText: 'they leave the cold north', lineId: 0 },
  { text: 'the', box: { x: 140, y: 80, w: 60, h: 20 }, confidence: 90, lineText: 'they leave the cold north', lineId: 0 },
  { text: 'thousands', box: { x: 0, y: 180, w: 60, h: 20 }, confidence: 90, lineText: 'thousands of kilometres', lineId: 1 },
  { text: 'of', box: { x: 70, y: 180, w: 60, h: 20 }, confidence: 90, lineText: 'thousands of kilometres', lineId: 1 },
  { text: 'kilometres', box: { x: 140, y: 180, w: 60, h: 20 }, confidence: 90, lineText: 'thousands of kilometres', lineId: 1 },
  { text: 'nature.', box: { x: 0, y: 280, w: 50, h: 20 }, confidence: 90, lineText: 'nature.', lineId: 2 },
];

const params: LineSweepParams = {
  minLineFraction: 0.5,
  minTravelHeights: 2,
  maxDurationMs: 1800,
  maxGapMs: 180,
  aboveToleranceHeights: 0.35,
  bandBelowHeights: 1.2,
  sideMarginHeights: 1.5,
  maxDriftHeights: 0.8,
  startJitterHeights: 0.4,
  reversalHeights: 0.8,
  rearmMs: 350,
};

function sample(t: number, x: number, y: number, present = true): FingertipSample {
  return { t, present, x, y };
}

/** Feed samples; collect every line-read trigger with its sample time. */
function feed(
  seq: FingertipSample[],
  start: LineSweepState = createLineSweepState(),
): { state: LineSweepState; triggers: { t: number; lineId: number }[] } {
  let state = start;
  const triggers: { t: number; lineId: number }[] = [];
  for (const s of seq) {
    const out = advanceLineSweep(state, s, words, params);
    state = out.state;
    if (out.triggeredLineId !== null) triggers.push({ t: s.t, lineId: out.triggeredLineId });
  }
  return { state, triggers };
}

/** Straight samples from x0 to x1 in `steps` equal increments. */
function line(t0: number, x0: number, x1: number, y: number, steps: number, dt = 33): FingertipSample[] {
  const out: FingertipSample[] = [];
  for (let i = 0; i <= steps; i++) {
    out.push(sample(t0 + i * dt, x0 + ((x1 - x0) * i) / steps, y));
  }
  return out;
}

describe('line sweep detection', () => {
  it('fires once on a left-to-right sweep underneath a line', () => {
    const { triggers } = feed(line(0, 10, 130, 110, 12));
    expect(triggers).toHaveLength(1);
    expect(triggers[0].lineId).toBe(0);
    // 120 px of travel at 10 px per 33 ms reaches the required 100 px.
    expect(triggers[0].t).toBeGreaterThanOrEqual(297);
    expect(triggers[0].t).toBeLessThanOrEqual(330);
  });

  it('does not fire again while the sweep stays on the same line', () => {
    const seq = [...line(0, 10, 130, 110, 12), ...line(430, 130, 190, 110, 6)];
    const { triggers, state } = feed(seq);
    expect(triggers).toHaveLength(1);
    expect(state.lockedLineId).toBe(0);
  });

  it('ignores a right-to-left sweep', () => {
    const { triggers, state } = feed(line(0, 180, 10, 110, 17));
    expect(triggers).toHaveLength(0);
    expect(state.lockedLineId).toBeNull();
  });

  it('ignores a sweep that does not travel far enough', () => {
    const { triggers } = feed(line(0, 10, 90, 110, 8));
    expect(triggers).toHaveLength(0);
  });

  it('ignores a slow sweep that takes longer than maxDurationMs', () => {
    // 120 px over 3000 ms: never accumulates 100 px inside a 1.8 s window.
    const { triggers } = feed(line(0, 10, 130, 110, 30, 100));
    expect(triggers).toHaveLength(0);
  });

  it('breaks a sweep when samples are farther apart than maxGapMs', () => {
    const seq = [
      ...line(0, 10, 50, 110, 4),
      sample(700, 130, 110), // gap > 180 ms restarts the anchor here
    ];
    const { triggers } = feed(seq);
    expect(triggers).toHaveLength(0);
  });

  it('ignores movement that is not underneath a line', () => {
    const between = feed(line(0, 10, 180, 150, 17));
    expect(between.triggers).toHaveLength(0);
    const tooLow = feed(line(0, 10, 180, 130, 17));
    expect(tooLow.triggers).toHaveLength(0);
  });

  it('allows small vertical wobble while staying under the line', () => {
    const seq = [
      sample(0, 10, 110),
      sample(33, 30, 104),
      sample(66, 50, 116),
      sample(99, 70, 108),
      sample(132, 90, 112),
      sample(165, 110, 106),
      sample(198, 130, 110),
    ];
    expect(feed(seq).triggers).toHaveLength(1);
  });

  it('resets the sweep when vertical drift exceeds maxDriftHeights', () => {
    const seq = [
      sample(0, 10, 96),
      sample(33, 30, 106),
      sample(66, 50, 112),
      sample(99, 70, 113), // 17 px from start y=96, still in the band -> reset
      sample(132, 90, 110),
      sample(165, 110, 110),
      sample(198, 130, 110),
    ];
    const { triggers } = feed(seq);
    expect(triggers).toHaveLength(0);
  });

  it('resets progress after a rightward sweep doubles back', () => {
    const withReversal = [
      sample(0, 10, 110),
      sample(33, 30, 110),
      sample(66, 50, 110),
      sample(99, 70, 110), // 60 px right
      sample(132, 60, 110),
      sample(165, 50, 110), // back left past 70 - 16 -> fresh anchor at 50
      sample(198, 70, 110),
      sample(231, 90, 110),
      sample(264, 110, 110),
      sample(297, 130, 110), // only 80 px from the new anchor
    ];
    expect(feed(withReversal).triggers).toHaveLength(0);

    // Continuing the rightward stroke far enough does fire.
    const completed = [...withReversal, sample(330, 150, 110), sample(363, 170, 110)];
    expect(feed(completed).triggers.map((t) => t.lineId)).toEqual([0]);
  });

  it('lets an intentional rightward sweep after a leftward pass work', () => {
    const seq = [...line(0, 180, 40, 110, 14), ...line(495, 40, 140, 110, 10)];
    const { triggers } = feed(seq);
    expect(triggers).toHaveLength(1);
    expect(triggers[0].lineId).toBe(0);
  });

  it('uses the absolute minimum travel for a very short line', () => {
    expect(feed(line(0, 0, 50, 310, 5)).triggers.map((t) => t.lineId)).toEqual([2]);
    expect(feed(line(0, 0, 30, 310, 3)).triggers).toHaveLength(0);
  });

  it('can sweep another line immediately after one has fired', () => {
    const seq = [...line(0, 10, 130, 110, 12), ...line(429, 10, 130, 210, 12)];
    const { triggers } = feed(seq);
    expect(triggers.map((t) => t.lineId)).toEqual([0, 1]);
  });

  it('stays locked through a short gap out of the band, then re-arms', () => {
    const fired = feed(line(0, 10, 130, 110, 12));
    expect(fired.triggers).toHaveLength(1);
    let state = fired.state;
    const run = (seq: FingertipSample[]) => {
      const out = feed(seq, state);
      state = out.state;
      return out.triggers;
    };

    // Out of the band for under 350 ms, then back for a full sweep: locked.
    expect(run([sample(330, 130, 150), sample(430, 130, 150)])).toHaveLength(0);
    expect(run(line(462, 10, 130, 110, 12))).toHaveLength(0);

    // Leave the band for 350 ms or more, then sweep the same line again.
    expect(run([sample(900, 130, 150), sample(1260, 130, 150)])).toHaveLength(0);
    expect(run(line(1293, 10, 130, 110, 12)).map((t) => t.lineId)).toEqual([0]);
  });

  it('clears a locked line and an in-progress sweep when the hand leaves', () => {
    const fired = feed(line(0, 10, 130, 110, 12));
    expect(fired.triggers).toHaveLength(1);
    const afterLoss = [
      sample(330, 0, 0, false),
      ...line(363, 10, 130, 110, 12),
    ];
    expect(feed(afterLoss, fired.state).triggers.map((t) => t.lineId)).toEqual([0]);

    // Partial sweep, lift, return: starts from scratch.
    const partial = feed([sample(0, 10, 110), sample(33, 70, 110)]);
    expect(partial.triggers).toHaveLength(0);
    const restarted = [sample(66, 0, 0, false), ...line(99, 10, 90, 110, 8)];
    expect(feed(restarted, partial.state).triggers).toHaveLength(0);
  });
});

describe('lineWordIndices', () => {
  it('returns one line’s word indices ordered left to right', () => {
    const mixed: WordRecord[] = [
      { text: 'c', box: { x: 140, y: 80, w: 50, h: 20 }, confidence: 90, lineText: 'a b c', lineId: 7 },
      { text: 'a', box: { x: 0, y: 80, w: 50, h: 20 }, confidence: 90, lineText: 'a b c', lineId: 7 },
      { text: 'other', box: { x: 0, y: 180, w: 50, h: 20 }, confidence: 90, lineText: 'other', lineId: 8 },
      { text: 'b', box: { x: 70, y: 80, w: 50, h: 20 }, confidence: 90, lineText: 'a b c', lineId: 7 },
    ];
    expect(lineWordIndices(mixed, 7)).toEqual([1, 3, 0]);
    expect(lineWordIndices(mixed, 8)).toEqual([2]);
    expect(lineWordIndices(mixed, 9)).toEqual([]);
  });
});
