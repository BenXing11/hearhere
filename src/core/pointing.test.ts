import { describe, expect, it } from 'vitest';
import {
  advancePointing,
  createPointingState,
  type PointingParams,
  type PointingState,
} from './pointing';
import type { FingertipSample, PointingFrame, WordRecord } from './types';

/* Words on three lines, box height 20 (median height 20):
 * line 1 (bottom 50):  alpha [0,60]    beta [70,130]
 * line 2 (bottom 100): gamma [0,60]    delta [70,130]
 * line 3 (bottom 150): epsilon [0,60]
 */
const words: WordRecord[] = [
  { text: 'alpha', box: { x: 0, y: 30, w: 60, h: 20 }, confidence: 90, lineText: 'alpha beta' },
  { text: 'beta', box: { x: 70, y: 30, w: 60, h: 20 }, confidence: 90, lineText: 'alpha beta' },
  { text: 'gamma', box: { x: 0, y: 80, w: 60, h: 20 }, confidence: 90, lineText: 'gamma delta' },
  { text: 'delta', box: { x: 70, y: 80, w: 60, h: 20 }, confidence: 90, lineText: 'gamma delta' },
  { text: 'epsilon', box: { x: 0, y: 130, w: 60, h: 20 }, confidence: 90, lineText: 'epsilon' },
];
const ALPHA = 0;
const GAMMA = 2;
const DELTA = 3;

const params: PointingParams = {
  dwellMs: 200,
  maxSpeedPxPerSec: 150,
  speedRefWidthPx: 1280,
  speedWindowMs: 100,
  maxDistanceHeights: 2.5, // 50 px at median height 20
  belowToleranceHeights: 0.35, // 7 px
  hysteresisMarginHeights: 0.6, // 12 px
  displaySmoothing: 0.5,
};

/** Camera width for the tests: the speed limit stays 150 px/s. */
const FRAME = 1280;

function sample(t: number, x: number, y: number, present = true): FingertipSample {
  return { t, present, x, y };
}

/** Feed a sequence of samples; collect commits with their sample time. */
function run(
  seq: FingertipSample[],
  frameWidth: number = FRAME,
  start: PointingState = createPointingState(),
): { state: PointingState; commits: { t: number; index: number }[]; lost: number; frame: PointingFrame | undefined } {
  let state = start;
  const commits: { t: number; index: number }[] = [];
  let lost = 0;
  let frame: PointingFrame | undefined;
  for (const s of seq) {
    const out = advancePointing(state, s, words, frameWidth, params);
    state = out.state;
    frame = out.frame;
    for (const ev of out.events) {
      if (ev.type === 'commit') commits.push({ t: s.t, index: ev.index });
      else lost += 1;
    }
  }
  return { state, commits, lost, frame };
}

describe('word selection', () => {
  it('picks the word whose span contains x and whose bottom sits just above the fingertip', () => {
    // 7 px below gamma's bottom edge, inside gamma's span.
    const { frame } = run([sample(0, 30, 107)]);
    expect(frame?.activeIndex).toBe(GAMMA);
  });

  it('selects the word above the fingertip when resting between lines', () => {
    // 40 px below alpha, 10 px above gamma's bottom edge: only alpha
    // qualifies (gamma's bottom edge is below the fingertip, and the
    // fingertip is above it beyond tolerance).
    const { frame } = run([sample(0, 30, 90)]);
    expect(frame?.activeIndex).toBe(ALPHA);
  });

  it('takes the nearer bottom edge when two words both qualify', () => {
    // 5 px above gamma's bottom edge — inside tolerance, and nearer than
    // alpha's bottom edge 45 px above.
    const { frame } = run([sample(0, 30, 95)]);
    expect(frame?.activeIndex).toBe(GAMMA);
  });

  it('ignores the fingertip when no span contains x', () => {
    const { frame } = run([sample(0, 300, 107)]);
    expect(frame?.activeIndex).toBeNull();
  });

  it('ignores words too far above the fingertip', () => {
    // 120 px below gamma's bottom edge: beyond 2.5 median heights.
    const { frame } = run([sample(0, 30, 220)]);
    expect(frame?.activeIndex).toBeNull();
  });

  it('points at nothing when no words are stored', () => {
    const out = advancePointing(createPointingState(), sample(0, 30, 107), [], FRAME, params);
    expect(out.frame.activeIndex).toBeNull();
  });
});

describe('dwell', () => {
  it('commits once after holding still for dwellMs', () => {
    const seq: FingertipSample[] = [];
    for (let t = 0; t <= 300; t += 33) seq.push(sample(t, 30, 107));
    const { commits } = run(seq);
    expect(commits.length).toBe(1);
    expect(commits[0]?.index).toBe(GAMMA);
  });

  it('does not commit before dwellMs has passed', () => {
    const seq: FingertipSample[] = [];
    for (let t = 0; t <= 165; t += 33) seq.push(sample(t, 30, 107));
    const { commits } = run(seq);
    expect(commits.length).toBe(0);
  });

  it('resets the dwell when the target word changes', () => {
    // 132 ms on gamma, then move to delta: the dwell must start over.
    const seq: FingertipSample[] = [];
    for (let t = 0; t <= 132; t += 33) seq.push(sample(t, 30, 107));
    for (let t = 165; t <= 264; t += 33) seq.push(sample(t, 100, 107));
    const first = run(seq);
    expect(first.commits.length).toBe(0);
    // Without the reset a commit would have fired at t≈200 on gamma.
    const seq2: FingertipSample[] = [];
    for (let t = 297; t <= 462; t += 33) seq2.push(sample(t, 100, 107));
    const second = run(seq2, FRAME, first.state);
    expect(second.commits.length).toBe(1);
    expect(second.commits[0]?.index).toBe(DELTA);
  });
});

describe('speed gate', () => {
  it('never commits while sweeping across a line', () => {
    // 30 px every 33 ms ≈ 900 px/s across every span.
    const seq: FingertipSample[] = [];
    for (let i = 0; i <= 20; i++) seq.push(sample(i * 33, i * 30, 107));
    const { commits } = run(seq);
    expect(commits.length).toBe(0);
  });

  it('lets single-frame jitter through the gate', () => {
    // ±2 px wobble around one spot: windowed displacement stays tiny.
    const seq: FingertipSample[] = [];
    for (let i = 0; i <= 12; i++) {
      seq.push(sample(i * 33, 30 + (i % 2) * 2, 107));
    }
    const { commits } = run(seq);
    expect(commits.length).toBe(1);
    expect(commits[0]?.index).toBe(GAMMA);
  });

  it('scales the speed limit to the frame width', () => {
    // ±12 px wobble ≈ 240 px/s: under the 300 px/s limit of a 2560 px
    // frame, over the 150 px/s limit of a 1280 px frame.
    const seq: FingertipSample[] = [];
    for (let i = 0; i <= 12; i++) {
      seq.push(sample(i * 33, 30 + (i % 2 === 0 ? -12 : 12), 107));
    }
    expect(run(seq, 2560).commits.length).toBe(1);
    expect(run(seq, 1280).commits.length).toBe(0);
  });
});

describe('hand loss', () => {
  it('clears the highlight, resets the dwell and reports lost', () => {
    const seq: FingertipSample[] = [];
    for (let t = 0; t <= 132; t += 33) seq.push(sample(t, 30, 107));
    const engaged = run(seq);
    expect(engaged.frame?.activeIndex).toBe(GAMMA);

    const after = run([sample(165, 0, 0, false)], FRAME, engaged.state);
    expect(after.frame?.activeIndex).toBeNull();
    expect(after.frame?.committedIndex).toBeNull();
    expect(after.lost).toBe(1);

    // Re-entering restarts the dwell from zero.
    const seq2: FingertipSample[] = [];
    for (let t = 198; t <= 429; t += 33) seq2.push(sample(t, 30, 107));
    const back = run(seq2, FRAME, after.state);
    expect(back.commits.length).toBe(1);
  });

  it('does not report lost when there was nothing to lose', () => {
    const { lost } = run([sample(0, 0, 0, false)]);
    expect(lost).toBe(0);
  });
});

describe('no repeat on the same word', () => {
  it('speaks once however long the finger rests after the commit', () => {
    const seq: FingertipSample[] = [];
    for (let t = 0; t <= 1000; t += 33) seq.push(sample(t, 30, 107));
    const { commits } = run(seq);
    expect(commits.length).toBe(1);
  });

  it('re-arms a word once the finger has left it', () => {
    // gamma → delta → back to gamma: three commits.
    const seq: FingertipSample[] = [];
    for (let t = 0; t <= 600; t += 33) seq.push(sample(t, 30, 107));
    for (let t = 633; t <= 900; t += 33) seq.push(sample(t, 100, 107));
    for (let t = 933; t <= 1300; t += 33) seq.push(sample(t, 30, 107));
    const { commits } = run(seq);
    expect(commits.map((c) => c.index)).toEqual([GAMMA, DELTA, GAMMA]);
  });
});

describe('flicker between neighbours', () => {
  it('holds one word while the fingertip jitters at a shared edge', () => {
    // Start just inside alpha, then wobble past its right edge into the
    // gap before beta. Hysteresis (12 px margin) keeps alpha the whole
    // time; a fresh selection would find nothing at all in the gap.
    const seq: FingertipSample[] = [];
    for (let i = 0; i <= 12; i++) {
      const x = i === 0 ? 58 : 62 + (i % 2) * 6; // 58, then 62/68/62/68…
      seq.push(sample(i * 33, x, 57));
    }
    const { commits, frame } = run(seq);
    expect(frame?.activeIndex).toBe(ALPHA);
    expect(commits.map((c) => c.index)).toEqual([ALPHA]);
  });
});
