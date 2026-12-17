/**
 * Lightweight in-memory sliding-window rate limiter for auth endpoints.
 */
const createRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 30 } = {}) => {
  const hits = new Map();

  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(key);

    if (!record || now > record.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    record.count += 1;
    if (record.count > max) {
      return res.status(429).json({
        success: false,
        message: 'Too many requests. Please try again later.',
      });
    }
    return next();
  };
};

module.exports = { createRateLimiter };
