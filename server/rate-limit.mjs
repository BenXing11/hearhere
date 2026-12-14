/**
 * Simple in-memory sliding-window rate limiter, keyed by IP. Good
 * enough for a single-instance demo service; no dependencies.
 */
export function createRateLimiter({ windowMs, max }) {
  /** ip -> timestamps of accepted requests inside the window */
  const hits = new Map();

  return {
    /**
     * Record a request attempt. Returns whether it is allowed and how
     * long until the oldest hit expires (for Retry-After style hints).
     */
    check(ip, now = Date.now()) {
      const fresh = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
      if (fresh.length >= max) {
        hits.set(ip, fresh);
        return { allowed: false, retryAfterMs: Math.max(0, windowMs - (now - fresh[0])) };
      }
      fresh.push(now);
      hits.set(ip, fresh);
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}
