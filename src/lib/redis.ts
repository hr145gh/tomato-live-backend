import { Redis } from 'ioredis';
import { config } from '../config.js';

export const redis = new Redis(config.REDIS_URL, {
  password: config.REDIS_TOKEN,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 5000,
  commandTimeout: 5000,
});

redis.on('error', (error: Error) => {
  console.error('Redis connection error:', error.message);
});
