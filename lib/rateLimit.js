/**
 * RATE LIMITER
 * Protects auth endpoints from brute force.
 * Uses in-memory store (fine for Vercel serverless with short cold starts).
 * Upgrade to Vercel KV / Upstash Redis for production at scale.
 */

const store = new Map();

export function rateLimit({ windowMs = 15 * 60 * 1000, max = 10, keyFn }) {
  return (ip) => {
    const key = keyFn ? keyFn(ip) : ip;
    const now = Date.now();

    if (!store.has(key)) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      return { ok: true, remaining: max - 1 };
    }

    const entry = store.get(key);

    if (now > entry.resetAt) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      return { ok: true, remaining: max - 1 };
    }

    entry.count++;
    if (entry.count > max) {
      return {
        ok: false,
        remaining: 0,
        retryAfter: Math.ceil((entry.resetAt - now) / 1000),
      };
    }

    return { ok: true, remaining: max - entry.count };
  };
}

// Pre-configured limiters
export const authLimiter     = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });  // 10 attempts / 15 min
export const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5  });  // 5 registrations / hr
export const apiLimiter      = rateLimit({ windowMs: 60 * 1000,       max: 60 });  // 60 req / min

export function getIp(req) {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip')
    || 'unknown';
}
