/**
 * Simple in-memory sliding-window rate limiter, keyed by IP (or any key).
 * Good enough for a single-instance demo service; no dependencies.
 * Expired keys are swept out once per window so memory stays bounded
 * across many distinct clients.
 */
export function createRateLimiter({ windowMs, max }) {
  /** key -> timestamps of accepted requests inside the window */
  const hits = new Map();
  let lastSweep = Number.NEGATIVE_INFINITY;

  const sweep = (now) => {
    for (const [key, stamps] of hits) {
      const fresh = stamps.filter((t) => now - t < windowMs);
      if (fresh.length > 0) hits.set(key, fresh);
      else hits.delete(key);
    }
    lastSweep = now;
  };

  return {
    /**
     * Record a request attempt. Returns whether it is allowed and how
     * long until the oldest hit expires (for Retry-After style hints).
     */
    check(key, now = Date.now()) {
      if (now - lastSweep >= windowMs) sweep(now);
      const fresh = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (fresh.length >= max) {
        hits.set(key, fresh);
        return { allowed: false, retryAfterMs: Math.max(0, windowMs - (now - fresh[0])) };
      }
      fresh.push(now);
      hits.set(key, fresh);
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}
