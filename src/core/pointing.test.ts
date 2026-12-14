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
  stillMs: 5000, // far outside every non-define test below
  stillRadiusHeights: 0.5, // 10 px
};

/** Params with a short stillness window for the define-stage tests. */
const stillParams: PointingParams = { ...params, stillMs: 600 };

/** Camera width for the tests: the speed limit stays 150 px/s. */
const FRAME = 1280;

function sample(t: number, x: number, y: number, present = true): FingertipSample {
  return { t, present, x, y };
}

/** Feed a sequence of samples; collect commits and defines with times. */
function run(
  seq: FingertipSample[],
  frameWidth: number = FRAME,
  start: PointingState = createPointingState(),
  use: PointingParams = params,
): {
  state: PointingState;
  commits: { t: number; index: number }[];
  defines: { t: number; index: number }[];
  lost: number;
  frame: PointingFrame | undefined;
} {
  let state = start;
  const commits: { t: number; index: number }[] = [];
  const defines: { t: number; index: number }[] = [];
  let lost = 0;
  let frame: PointingFrame | undefined;
  for (const s of seq) {
    const out = advancePointing(state, s, words, frameWidth, use);
    state = out.state;
    frame = out.frame;
    for (const ev of out.events) {
      if (ev.type === 'commit') commits.push({ t: s.t, index: ev.index });
      else if (ev.type === 'define') defines.push({ t: s.t, index: ev.index });
      else lost += 1;
    }
  }
  return { state, commits, defines, lost, frame };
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

describe('hold to define', () => {
  /** Rest on gamma (30, 107): commit at t≈198, define at t≈627 with
   *  stillMs 600 — about 1.5-2 s from the dwell's start in production. */
  function rest(from: number, to: number, x = 30): FingertipSample[] {
    const seq: FingertipSample[] = [];
    for (let t = from; t <= to; t += 33) seq.push(sample(t, x, 107));
    return seq;
  }

  it('asks for an explanation once after speaking and holding still', () => {
    const { commits, defines } = run(rest(0, 1300), FRAME, createPointingState(), stillParams);
    expect(commits.length).toBe(1);
    expect(defines.length).toBe(1); // however long the finger keeps resting
    expect(defines[0]?.index).toBe(GAMMA);
    expect(defines[0]?.t).toBeGreaterThanOrEqual(600);
  });

  it('does not let small jitter block the explanation', () => {
    const seq: FingertipSample[] = [];
    for (let i = 0; i * 33 <= 1300; i++) {
      seq.push(sample(i * 33, 30 + (i % 2) * 2, 107)); // ±2 px wobble
    }
    const { defines } = run(seq, FRAME, createPointingState(), stillParams);
    expect(defines.length).toBe(1);
    expect(defines[0]?.index).toBe(GAMMA);
  });

  it('restarts the stillness window when the finger wanders off', () => {
    // Still for 300 ms, jump 30 px (three times the 10 px radius), then
    // hold again: the explanation must come 600 ms after the drift was
    // detected (t≈627), not at the original window's end.
    const seq = [...rest(0, 297), ...rest(330, 1320, 60)];
    const { defines } = run(seq, FRAME, createPointingState(), stillParams);
    expect(defines.length).toBe(1);
    expect(defines[0]?.index).toBe(GAMMA);
    expect(defines[0]?.t).toBeGreaterThanOrEqual(1227); // after the restart
  });

  it('never asks without a commit', () => {
    // A fast sweep: nothing is ever spoken, so nothing is explained.
    const seq: FingertipSample[] = [];
    for (let i = 0; i <= 40; i++) seq.push(sample(i * 33, i * 30, 107));
    const { commits, defines } = run(seq, FRAME, createPointingState(), stillParams);
    expect(commits.length).toBe(0);
    expect(defines.length).toBe(0);
  });

  it('drops a pending explanation when the hand leaves', () => {
    // Rest long enough to commit (t≈198) but not to define, then lift.
    const engaged = run(rest(0, 396), FRAME, createPointingState(), stillParams);
    expect(engaged.commits.length).toBe(1);
    expect(engaged.defines.length).toBe(0);

    const after = run([sample(429, 0, 0, false)], FRAME, engaged.state, stillParams);
    expect(after.lost).toBe(1);

    // Returning starts a fresh engagement: one commit, one define.
    const back = run(rest(462, 1300), FRAME, after.state, stillParams);
    expect(back.commits.length).toBe(1);
    expect(back.defines.length).toBe(1);
    expect(back.defines[0]?.index).toBe(GAMMA);
  });

  it('re-arms when the finger moves to a new word', () => {
    // gamma spoken and explained, then delta: both explained, in order.
    // (The 100 ms speed window reads the jump as fast movement for two
    // extra samples, so delta's stillness anchor lands ~100 ms after
    // the word change — the sequence runs long enough to cover it.)
    const seq = [...rest(0, 693), ...rest(726, 1500, 100)];
    const { defines } = run(seq, FRAME, createPointingState(), stillParams);
    expect(defines.map((d) => d.index)).toEqual([GAMMA, DELTA]);
  });
});
