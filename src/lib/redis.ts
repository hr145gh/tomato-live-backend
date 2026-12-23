import { Redis } from 'ioredis';
import { config } from '../config.js';

export const redis = new Redis(config.REDIS_URL, {
  password: config.REDIS_TOKEN,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
});
