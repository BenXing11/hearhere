/**
 * UI-layer constants. Core tunables live in src/core/config.ts; these
 * are shell-only values that more than one component needs to agree
 * on, so their math stays in sync.
 */

/** The demo walkthrough video, linked from #why. Placeholder until the
 *  real upload — one constant, one place to swap. */
export const DEMO_VIDEO_URL = 'https://example.com/hearhere-demo-video';

/** The welcome ScrollExpand's runway, in screens of scroll. The paper
 *  transition reads the same numbers to know when the expansion has
 *  finished. Keep in step with Welcome's ScrollExpand props. */
export const WELCOME_SCROLL_DISTANCE = 1.15;
export const WELCOME_HOLD_DISTANCE = 0.3;

/** A quick tap still completes the sequence: after the press ends, the
 *  paper holds for at least this long before it falls. */
export const PAPER_MIN_HOLD_MS = 450;

/** The paper wrapper's fall. The component owns the crumple; this is
 *  the reveal's own timing (exempt from the 400 ms transition cap the
 *  same way the crumple is). */
export const PAPER_FALL_MS = 650;

/** The scroll hint appears this long after the paper has gone. */
export const SCROLL_HINT_DELAY_MS = 2500;
