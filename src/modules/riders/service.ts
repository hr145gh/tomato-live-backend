import { redis } from '../../lib/redis.js';
import { getPendingOffers } from './repository.js';
import { triggerDrainForRider } from '../dispatch/queue.js';

export async function updateRiderLocation(riderId: string, point: { lat: number; lng: number }): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const orderIds = await redis.smembers(`rider:${riderId}:orders`);
  const pipeline = redis.pipeline();
  pipeline.geoadd('riders:geo', point.lng, point.lat, riderId);
  pipeline.zadd('riders:lastseen', now, riderId);
  for (const orderId of orderIds) {
    pipeline.hset(`order:${orderId}:track`, {
      rider_lat: point.lat,
      rider_lng: point.lng,
      rider_updated_at: now,
    });
  }
  await pipeline.exec();
  triggerDrainForRider();
}

export function listPendingOffers(riderId: string) {
  return getPendingOffers(riderId);
}
