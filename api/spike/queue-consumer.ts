import { handleCallback } from '@vercel/queue';
import { redis } from '../../src/lib/redis.js';

export default handleCallback(async (message: { resultKey: string }) => {
  await redis.set(message.resultKey, new Date().toISOString());
});
