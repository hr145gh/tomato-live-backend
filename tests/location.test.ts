import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { redis } from '../src/lib/redis.js';
import { getNearestOnlineRiders } from '../src/modules/riders/location.js';

const riderIds = [randomUUID(), randomUUID(), randomUUID()];
const redisUrl = process.env.REDIS_URL ?? '';
const safeEnvironment = process.env.ALLOW_DESTRUCTIVE === 'true' &&
  (redisUrl.includes('localhost') || redisUrl.includes('127.0.0.1'));

if (!safeEnvironment)
  console.info('Location tests skipped; set ALLOW_DESTRUCTIVE=true and use localhost Redis (pnpm test:integration) to enable.');

describe.skipIf(!safeEnvironment)('getNearestOnlineRiders', () => {
  afterAll(async () => {
    const pipeline = redis.pipeline();
    for (const riderId of riderIds) {
      pipeline.zrem('riders:lastseen', riderId);
      pipeline.zrem('riders:geo', riderId);
    }
    await pipeline.exec();
    await redis.quit();
  });

  it('orders online riders by distance and excludes stale riders', async () => {
    const now = Math.floor(Date.now() / 1000);
    const pipeline = redis.pipeline();
    pipeline.geoadd('riders:geo', 0.01, 0, riderIds[0], 0.02, 0, riderIds[1], 0.005, 0, riderIds[2]);
    pipeline.zadd('riders:lastseen', now, riderIds[0], now, riderIds[1], now - 61, riderIds[2]);
    await pipeline.exec();

    const riders = await getNearestOnlineRiders({ lat: 0, lng: 0 }, 5, 10);
    expect(riders.map((rider) => rider.riderId)).toEqual([riderIds[0], riderIds[1]]);
    expect(riders[0].distanceKm).toBeLessThan(riders[1].distanceKm);
  });
});
