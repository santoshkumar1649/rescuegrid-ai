import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  skipInTest?: boolean;
  maxBuckets?: number;
}) {
  const buckets = new Map<string, Bucket>();
  const maxBuckets = Math.max(1, options.maxBuckets ?? 10_000);
  const cleanupIntervalMs = Math.max(1_000, Math.min(options.windowMs, 30_000));
  let nextCleanupAt = 0;
  let nextCapacitySweepAt = 0;

  return (req: Request, res: Response, next: NextFunction): void => {
    if (options.skipInTest && process.env.NODE_ENV === 'test') {
      next();
      return;
    }

    const key = req.ip ?? 'unknown';
    const now = Date.now();
    if (now >= nextCleanupAt) {
      for (const [bucketKey, bucket] of buckets) {
        if (now >= bucket.resetAt) buckets.delete(bucketKey);
      }
      nextCleanupAt = now + cleanupIntervalMs;
    }

    const existing = buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      if (!existing && buckets.size >= maxBuckets && now >= nextCapacitySweepAt) {
        for (const [bucketKey, bucket] of buckets) {
          if (now >= bucket.resetAt) buckets.delete(bucketKey);
        }
        nextCapacitySweepAt = now + cleanupIntervalMs;
      }

      if (!existing && buckets.size >= maxBuckets) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(options.windowMs / 1000))));
        res.status(429).json({
          error: 'Too Many Requests',
          message: 'Rate limit capacity reached. Please retry shortly.',
        });
        return;
      }

      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded. Please retry shortly.',
      });
      return;
    }

    existing.count += 1;
    next();
  };
}
