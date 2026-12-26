import { pool } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { redis } from '../../lib/redis.js';
import { calculateEta, type Coordinates } from '../../lib/eta.js';
import type { OrderEvent } from './delay.js';
import type { Role } from '../auth/service.js';

export type SupportActor = { id: string; role: Role };
export type SupportOrder = {
  id: string;
  customer_id: string;
  restaurant_id: string;
  status: string;
  payment_status: string;
  rider_id: string | null;
  restaurant_lat: number;
  restaurant_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
  delay_reason: string | null;
};

export async function getSupportOrder(orderId: string, actor: SupportActor): Promise<SupportOrder> {
  const result = await pool.query<SupportOrder>(
    `SELECT o.id, o.customer_id, o.restaurant_id, o.status, o.payment_status, o.rider_id, o.dropoff_lat,
       o.dropoff_lng, o.delay_reason, r.lat AS restaurant_lat, r.lng AS restaurant_lng
     FROM orders o JOIN restaurants r ON r.user_id = o.restaurant_id WHERE o.id = $1`,
    [orderId],
  );
  const order = result.rows[0];
  if (!order) throw new AppError('NOT_FOUND', 'Order not found', 404);
  assertOrderAccess(order, actor);
  return order;
}

function assertOrderAccess(order: Pick<SupportOrder, 'customer_id' | 'restaurant_id' | 'rider_id'>, actor: SupportActor): void {
  const allowed = actor.role === 'admin' ||
    (actor.role === 'customer' && order.customer_id === actor.id) ||
    (actor.role === 'restaurant' && order.restaurant_id === actor.id) ||
    (actor.role === 'rider' && order.rider_id === actor.id);
  if (!allowed) throw new AppError('FORBIDDEN', 'You cannot access this order', 403);
}

export async function getLatestCustomerOrder(customerId: string): Promise<string | null> {
  const result = await pool.query<{ id: string }>(
    'SELECT id FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1',
    [customerId],
  );
  return result.rows[0]?.id ?? null;
}

export async function getStatusTool(orderId: string, actor: SupportActor) {
  const order = await getSupportOrder(orderId, actor);
  return { order_id: order.id, status: order.status, payment_status: order.payment_status, delay_reason: order.delay_reason };
}

export async function getTimelineTool(orderId: string, actor: SupportActor): Promise<OrderEvent[]> {
  await getSupportOrder(orderId, actor);
  const result = await pool.query<OrderEvent>(
    'SELECT type, from_status, to_status, at FROM order_events WHERE order_id = $1 ORDER BY at',
    [orderId],
  );
  return result.rows;
}

export async function getEtaTool(orderId: string, actor: SupportActor) {
  const order = await getSupportOrder(orderId, actor);
  const track = await redis.hgetall(`order:${orderId}:track`);
  const lat = Number(track.rider_lat);
  const lng = Number(track.rider_lng);
  const rider: Coordinates | null = track.rider_lat !== undefined && track.rider_lng !== undefined &&
    Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  return {
    order_id: order.id,
    ...calculateEta(
      { lat: order.restaurant_lat, lng: order.restaurant_lng },
      { lat: order.dropoff_lat, lng: order.dropoff_lng },
      rider,
      ['PICKED_UP', 'DELIVERED'].includes(order.status),
    ),
  };
}
