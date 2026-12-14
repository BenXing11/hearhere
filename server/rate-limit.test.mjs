import { describe, expect, it } from 'vitest';
import { createRateLimiter } from './rate-limit.mjs';

const WINDOW = 60_000;
const MAX = 3;

describe('createRateLimiter', () => {
  it('allows up to max requests inside the window', () => {
    const limiter = createRateLimiter({ windowMs: WINDOW, max: MAX });
    for (let i = 0; i < MAX; i++) {
      expect(limiter.check('1.2.3.4', 1000 + i).allowed).toBe(true);
    }
  });

  it('blocks requests beyond max inside the window', () => {
    const limiter = createRateLimiter({ windowMs: WINDOW, max: MAX });
    for (let i = 0; i < MAX; i++) limiter.check('1.2.3.4', 1000 + i);
    const blocked = limiter.check('1.2.3.4', 1000 + MAX);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it('allows again once the window has passed', () => {
    const limiter = createRateLimiter({ windowMs: WINDOW, max: MAX });
    for (let i = 0; i < MAX; i++) limiter.check('1.2.3.4', 1000 + i);
    expect(limiter.check('1.2.3.4', 1000 + MAX).allowed).toBe(false);
    // The oldest hit was at t=1000: the window is clear after 61000.
    expect(limiter.check('1.2.3.4', 1000 + WINDOW + 1).allowed).toBe(true);
  });

  it('keeps IPs independent', () => {
    const limiter = createRateLimiter({ windowMs: WINDOW, max: MAX });
    for (let i = 0; i < MAX; i++) limiter.check('1.2.3.4', 1000 + i);
    expect(limiter.check('5.6.7.8', 1000).allowed).toBe(true);
  });

  it('forgets expired hits so memory stays bounded', () => {
    const limiter = createRateLimiter({ windowMs: WINDOW, max: MAX });
    limiter.check('1.2.3.4', 0);
    limiter.check('1.2.3.4', 1000 + WINDOW + 1);
    // The t=0 hit expired: only one live entry remains.
    expect(limiter.check('1.2.3.4', 1000 + WINDOW + 2).allowed).toBe(true);
    expect(limiter.check('1.2.3.4', 1000 + WINDOW + 2).allowed).toBe(true);
    expect(limiter.check('1.2.3.4', 1000 + WINDOW + 3).allowed).toBe(false); // 3 live
  });
});
