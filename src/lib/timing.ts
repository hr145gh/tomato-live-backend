import { createMiddleware } from 'hono/factory';
import { pool } from './db.js';

export const timingMiddleware = createMiddleware(async (context, next) => {
  const startedAt = Date.now();
  try {
    await next();
  } finally {
    const ms = Date.now() - startedAt;
    if (ms > 1500) {
      console.warn('slow request', {
        method: context.req.method,
        path: context.req.routePath,
        ms,
        dbWaiting: pool.waitingCount,
      });
    }
  }
});
