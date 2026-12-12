const crypto = require('node:crypto');

const createDatabaseRateLimiter = (pool, secret, {
  windowMs,
  buckets,
  production = process.env.NODE_ENV === 'production',
} = {}) => {
  if (!Number.isSafeInteger(windowMs) || windowMs < 1 || typeof buckets !== 'function') {
    throw new TypeError('A positive rate-limit window and bucket definitions are required.');
  }

  if (!production) return (_req, _res, next) => next();

  return async (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const definitions = buckets(req, ip);
    const inputRows = definitions.map(({ key, limit }) => ({
      bucketKey: crypto.createHmac('sha256', secret).update(key).digest('hex'),
      limit,
    }));

    try {
      await pool.query('DELETE FROM auth_rate_limit_buckets WHERE expires_at <= NOW()');
      const values = inputRows.map(() => '(?, ?)').join(', ');
      const params = inputRows.flatMap(({ bucketKey, limit }) => [bucketKey, limit]);
      params.push(windowMs);
      const [rows] = await pool.query(
        `WITH input(bucket_key, max_hits) AS (VALUES ${values}),
         updated AS (
           INSERT INTO auth_rate_limit_buckets (bucket_key, hit_count, expires_at)
           SELECT bucket_key, 1, NOW() + (? * INTERVAL '1 millisecond') FROM input
           ON CONFLICT (bucket_key) DO UPDATE SET
             hit_count = CASE
               WHEN auth_rate_limit_buckets.expires_at <= NOW() THEN 1
               ELSE auth_rate_limit_buckets.hit_count + 1
             END,
             expires_at = CASE
               WHEN auth_rate_limit_buckets.expires_at <= NOW() THEN EXCLUDED.expires_at
               ELSE auth_rate_limit_buckets.expires_at
             END
           RETURNING bucket_key, hit_count, expires_at
         )
         SELECT updated.bucket_key, updated.hit_count, updated.expires_at, input.max_hits
         FROM updated JOIN input USING (bucket_key)`,
        params
      );

      const exceeded = rows.find((row) => Number(row.hit_count) > Number(row.max_hits));
      if (exceeded) {
        const retryAfter = Math.max(
          1,
          Math.ceil((new Date(exceeded.expires_at).getTime() - Date.now()) / 1000)
        );
        res.set('Retry-After', String(retryAfter));
        res.set('Cache-Control', 'no-store');
        return res.status(429).json({
          success: false,
          message: 'Too many authentication attempts. Please try again later.',
        });
      }
      return next();
    } catch (error) {
      console.error('Shared authentication rate-limit check failed:', error.message);
      return res.status(503).json({
        success: false,
        message: 'Authentication is temporarily unavailable. Please try again later.',
      });
    }
  };
};

module.exports = createDatabaseRateLimiter;
