import { redis } from '../../lib/redis.js';
import { OFFLINE_AFTER_SECONDS } from '../../config.js';

export type RiderDistance = { riderId: string; distanceKm: number };

export async function getNearestOnlineRiders(
  point: { lat: number; lng: number },
  radiusKm: number,
  limit: number,
): Promise<RiderDistance[]> {
  const results = (await redis.call(
    'GEOSEARCH', 'riders:geo', 'FROMLONLAT', String(point.lng), String(point.lat),
    'BYRADIUS', String(radiusKm), 'km', 'ASC', 'WITHDIST', 'COUNT', String(limit),
  )) as [string, string][];
  const now = Math.floor(Date.now() / 1000);
  const pipeline = redis.pipeline();
  for (const [riderId] of results) pipeline.zscore('riders:lastseen', riderId);
  const seen = await pipeline.exec();
  return results.flatMap(([riderId, distance], index) => {
    const score = Number(seen?.[index]?.[1]);
    // Online status is checked at lookup time so no sweeper needs to maintain it.
    if (!Number.isFinite(score) || now - score > OFFLINE_AFTER_SECONDS) return [];
    return [{ riderId, distanceKm: Number(distance) }];
  });
}
