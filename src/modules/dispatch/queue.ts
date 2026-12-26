import { waitUntil } from '@vercel/functions';
import { redis } from '../../lib/redis.js';
import { dispatchOrder, expireOffer, reapExpiredOffers, sweepUndispatchedOrders } from './service.js';

const JOBS_KEY = 'jobs:due';
let lastDrainStartedAt = 0;

async function enqueue(kind: 'dispatch' | 'expire', id: string, delaySeconds: number): Promise<void> {
  await redis.zadd(JOBS_KEY, 'NX', Date.now() + delaySeconds * 1000, `${kind}:${id}`);
}

export async function enqueueDispatch(orderId: string, delaySeconds = 0): Promise<void> {
  await redis.zadd(JOBS_KEY, 'NX', Date.now() + delaySeconds * 1000, `dispatch:${orderId}`);
  triggerDrain();
}

export function enqueueExpiry(offerId: string, delaySeconds: number): Promise<void> {
  return enqueue('expire', offerId, delaySeconds);
}

export async function processDueJobs(limit = 20): Promise<void> {
  await runSafetyNets();
  const jobs = await redis.zrangebyscore(JOBS_KEY, '-inf', Date.now(), 'LIMIT', 0, limit);
  for (const job of jobs) {
    if ((await redis.zrem(JOBS_KEY, job)) !== 1) continue;
    const [kind, id] = job.split(':', 2);
    try {
      if (kind === 'dispatch' && id) await dispatchOrder(id);
      if (kind === 'expire' && id) await expireOffer(id);
    } catch (error) {
      console.error('Dispatch job failed', { job, error });
      await redis.zadd(JOBS_KEY, Date.now() + 5_000, job);
    }
  }
}

async function runSafetyNets(): Promise<void> {
  const acquired = await redis.set('dispatch:safety-lock', '1', 'EX', 10, 'NX');
  if (!acquired) return;
  await reapExpiredOffers();
  await sweepUndispatchedOrders();
}

export function triggerDrain(): void {
  lastDrainStartedAt = Date.now();
  runDrain();
}

export function triggerDrainForRider(): void {
  if (Date.now() - lastDrainStartedAt < 500) return;
  lastDrainStartedAt = Date.now();
  runDrain();
}

function runDrain(): void {
  waitUntil(processDueJobs().catch((error: unknown) => {
    console.error('Dispatch queue drain failed', error);
  }));
}
