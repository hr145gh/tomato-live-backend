import type { PoolClient } from 'pg';
import { DISPATCH_CANDIDATE_LIMIT, DISPATCH_MAX_AGE_SECONDS, DISPATCH_RADIUS_KM, OFFER_TTL_SECONDS } from '../../config.js';
import { withTransaction } from '../../lib/db.js';
import { pool } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { redis } from '../../lib/redis.js';
import { getNearestOnlineRiders } from '../riders/location.js';
import { enqueueDispatch, enqueueExpiry } from './queue.js';

type DispatchOrder = { status: string; rider_id: string | null; lat: number; lng: number; updated_at: Date };

export async function dispatchOrder(orderId: string): Promise<void> {
  const result = await withTransaction(async (client) => {
    const order = await client.query<DispatchOrder>(
      `SELECT o.status, o.rider_id, o.updated_at, r.lat, r.lng FROM orders o
       JOIN restaurants r ON r.user_id = o.restaurant_id WHERE o.id = $1`, [orderId],
    );
    const current = order.rows[0];
    if (!current || current.status !== 'READY' || current.rider_id ||
      current.updated_at.getTime() < Date.now() - DISPATCH_MAX_AGE_SECONDS * 1000) return null;
    const pending = await client.query("SELECT 1 FROM offers WHERE order_id = $1 AND status = 'PENDING' AND expires_at > now()", [orderId]);
    if (pending.rowCount) return null;
    return { lat: current.lat, lng: current.lng };
  });
  if (!result) return;

  const attempts = Number((await redis.hget('dispatch:attempts', orderId)) ?? 0);
  const radius = DISPATCH_RADIUS_KM * (attempts >= 3 ? 2 : 1);
  const nearby = await getNearestOnlineRiders({ lat: result.lat, lng: result.lng }, radius, DISPATCH_CANDIDATE_LIMIT);
  const candidateIds = nearby.map((rider) => rider.riderId);
  if (!candidateIds.length) {
    await recordNoCandidate(orderId);
    return;
  }

  const outcome = await withTransaction(async (client) => {
    const riders = await client.query<{ user_id: string }>(
      `SELECT r.user_id FROM riders r
       WHERE r.user_id = ANY($1::uuid[])
         AND r.active_orders + (
           SELECT count(*) FROM offers pending
           WHERE pending.rider_id = r.user_id AND pending.status = 'PENDING' AND pending.expires_at > now()
         ) < r.capacity
         AND NOT EXISTS (SELECT 1 FROM offers previous WHERE previous.order_id = $2 AND previous.rider_id = r.user_id)
       ORDER BY array_position($1::uuid[], r.user_id) LIMIT 1`, [candidateIds, orderId],
    );
    const rider = riders.rows[0];
    if (!rider) return { type: 'no_rider' as const };
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO offers (order_id, rider_id, status, expires_at) VALUES ($1, $2, 'PENDING', now() + ($3 * interval '1 second')) ON CONFLICT DO NOTHING RETURNING id",
      [orderId, rider.user_id, OFFER_TTL_SECONDS],
    );
    const offerId = inserted.rows[0]?.id;
    if (!offerId) return { type: 'conflict' as const };
    await client.query("INSERT INTO order_events (order_id, type, meta) VALUES ($1, 'OFFER_CREATED', $2)", [orderId, JSON.stringify({ rider_id: rider.user_id })]);
    return { type: 'created' as const, offerId };
  });
  if (outcome.type === 'no_rider') {
    await recordNoCandidate(orderId);
    return;
  }
  if (outcome.type === 'conflict') return;
  await enqueueExpiry(outcome.offerId, OFFER_TTL_SECONDS + 1);
}

async function recordNoCandidate(orderId: string): Promise<void> {
  const attempts = await redis.hincrby('dispatch:attempts', orderId, 1);
  await withTransaction(async (client) => {
    if (attempts === 1) await client.query("INSERT INTO order_events (order_id, type) VALUES ($1, 'NO_RIDER_AVAILABLE')", [orderId]);
    if (attempts >= 60) await client.query("INSERT INTO order_events (order_id, type, meta) VALUES ($1, 'DISPATCH_GAVE_UP', $2)", [orderId, JSON.stringify({ attempts })]);
  });
  if (attempts < 60) await enqueueDispatch(orderId, 5);
}

export async function expireOffer(offerId: string): Promise<void> {
  const orderId = await withTransaction(async (client) => {
    const result = await client.query<{ order_id: string }>(
      "UPDATE offers SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING' AND expires_at <= now() RETURNING order_id", [offerId],
    );
    const row = result.rows[0];
    if (!row) return null;
    await client.query("INSERT INTO order_events (order_id, type, meta) VALUES ($1, 'OFFER_EXPIRED', $2)", [row.order_id, JSON.stringify({ offer_id: offerId })]);
    return row.order_id;
  });
  if (orderId) await enqueueDispatch(orderId);
}

export async function reapExpiredOffers(): Promise<void> {
  const expired = await withTransaction(async (client) => {
    const result = await client.query<{ id: string; order_id: string }>(
      "UPDATE offers SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at <= now() RETURNING id, order_id",
    );
    for (const row of result.rows) {
      await client.query("INSERT INTO order_events (order_id, type, meta) VALUES ($1, 'OFFER_EXPIRED', $2)", [row.order_id, JSON.stringify({ offer_id: row.id })]);
    }
    return result.rows;
  });
  for (const offer of expired) await enqueueDispatch(offer.order_id);
}

export async function sweepUndispatchedOrders(): Promise<void> {
  // The safety net must not restart stale or exhausted dispatch attempts.
  const result = await pool.query<{ id: string }>(
    `SELECT o.id FROM orders o WHERE o.status = 'READY' AND o.rider_id IS NULL
       AND o.updated_at < now() - interval '10 seconds'
       AND o.updated_at >= now() - ($1 * interval '1 second')
       AND NOT EXISTS (SELECT 1 FROM offers f WHERE f.order_id = o.id AND f.status = 'PENDING')
       AND NOT EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.type = 'DISPATCH_GAVE_UP')
     ORDER BY o.updated_at LIMIT 50`, [DISPATCH_MAX_AGE_SECONDS],
  );
  for (const order of result.rows) await enqueueDispatch(order.id);
}

export async function releaseRiderSlot(client: PoolClient, orderId: string): Promise<string | null> {
  await client.query("UPDATE offers SET status = 'CANCELLED' WHERE order_id = $1 AND status = 'PENDING'", [orderId]);
  const result = await client.query<{ rider_id: string | null }>('SELECT rider_id FROM orders WHERE id = $1', [orderId]);
  const riderId = result.rows[0]?.rider_id ?? null;
  if (riderId) await client.query('UPDATE riders SET active_orders = GREATEST(active_orders - 1, 0) WHERE user_id = $1', [riderId]);
  return riderId;
}

export async function acceptOffer(offerId: string, riderId: string) {
  return withTransaction(async (client) => {
    const existing = await client.query<{ order_id: string; status: string }>(
      'SELECT order_id, status FROM offers WHERE id = $1 AND rider_id = $2', [offerId, riderId],
    );
    const offer = existing.rows[0];
    if (!offer) throw new AppError('NOT_FOUND', 'Offer not found', 404);
    if (offer.status === 'ACCEPTED') {
      const current = await client.query('SELECT * FROM orders WHERE id = $1', [offer.order_id]);
      return { missing: false as const, order: current.rows[0] };
    }
    const accepted = await client.query<{ order_id: string }>(
      "UPDATE offers SET status = 'ACCEPTED', accepted_at = now() WHERE id = $1 AND rider_id = $2 AND status = 'PENDING' AND expires_at > now() RETURNING order_id", [offerId, riderId],
    );
    if (!accepted.rows[0]) throw new AppError('OFFER_EXPIRED', 'Offer expired', 409);
    // Reserve capacity atomically so concurrent acceptances cannot exceed it.
    const slot = await client.query('UPDATE riders SET active_orders = active_orders + 1 WHERE user_id = $1 AND active_orders < capacity RETURNING user_id', [riderId]);
    if (!slot.rowCount) throw new AppError('RIDER_AT_CAPACITY', 'Rider is at capacity', 409);
    // Assign only while READY and unassigned so competing offers cannot win too.
    const assigned = await client.query('UPDATE orders SET rider_id = $2, updated_at = now() WHERE id = $1 AND status = $3 AND rider_id IS NULL RETURNING *', [offer.order_id, riderId, 'READY']);
    if (!assigned.rowCount) throw new AppError('ORDER_ALREADY_ASSIGNED', 'Order already assigned', 409);
    await client.query("INSERT INTO order_events (order_id, type, meta) VALUES ($1, 'OFFER_ACCEPTED', $2)", [offer.order_id, JSON.stringify({ offer_id: offerId, rider_id: riderId })]);
    return { missing: false as const, order: assigned.rows[0] };
  });
}

export async function addAcceptedOrderTracking(riderId: string, orderId: string): Promise<void> {
  const pipeline = redis.pipeline();
  pipeline.sadd(`rider:${riderId}:orders`, orderId);
  pipeline.hset(`order:${orderId}:track`, { status: 'READY', rider_id: riderId });
  await pipeline.exec();
}

export async function removeRiderOrderTracking(riderId: string, orderId: string): Promise<void> {
  await redis.srem(`rider:${riderId}:orders`, orderId);
}
