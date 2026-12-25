import { createHash } from 'node:crypto';
import { withTransaction } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { redis } from '../../lib/redis.js';
import { releaseRiderSlot, removeRiderOrderTracking } from '../dispatch/service.js';
import { enqueueDispatch } from '../dispatch/queue.js';
import {
  getIdempotentOrder,
  getOrder,
  insertOrder,
  restaurantExists,
  updateOrderStatus,
  type OrderRow,
} from './repository.js';
import { legalTransitions } from './transitions.js';
import type { CreateOrder, OrderStatus } from './schema.js';
import type { Role } from '../auth/service.js';
import { classifyDelay, type OrderEvent } from '../support/delay.js';

export type Actor = { id: string; role: Role };

export function serializeOrder(order: OrderRow) {
  return {
    id: order.id,
    status: order.status,
    total: Number(order.total),
    payment_status: order.payment_status,
    rider_id: order.rider_id,
    restaurant_id: order.restaurant_id,
    created_at: order.created_at.toISOString(),
    updated_at: order.updated_at.toISOString(),
  };
}

export async function createOrder(
  customerId: string,
  key: string,
  input: CreateOrder,
) {
  const normalized = {
    restaurant_id: input.restaurant_id,
    items: input.items,
    delivery: input.delivery,
  };
  const hash = createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex');
  const total = input.items.reduce(
    (sum, item) => sum + item.qty * item.price,
    0,
  );
  const roundedTotal = Math.round((total + Number.EPSILON) * 100) / 100;
  return withTransaction(async (client) => {
    if (!(await restaurantExists(client, input.restaurant_id)))
      throw new AppError('NOT_FOUND', 'Restaurant not found', 404);
    const inserted = await insertOrder(client, {
      customerId,
      restaurantId: input.restaurant_id,
      total: roundedTotal,
      items: input.items,
      lat: input.delivery.lat,
      lng: input.delivery.lng,
      key,
      hash,
    });
    const order =
      inserted ?? (await getIdempotentOrder(client, customerId, key));
    if (!order)
      throw new AppError('INTERNAL_ERROR', 'Could not load created order', 500);
    if (order.request_hash !== hash)
      throw new AppError(
        'IDEMPOTENCY_KEY_REUSED',
        'Idempotency key was used with a different request',
        422,
      );
    if (inserted)
      await client.query(
        "INSERT INTO order_events (order_id, type, to_status) VALUES ($1, 'ORDER_CREATED', 'PLACED')",
        [order.id],
      );
    return serializeOrder(order);
  });
}

export async function readOrder(id: string, actor: Actor) {
  const order = await withTransaction((client) => getOrder(client, id));
  if (!order) throw new AppError('NOT_FOUND', 'Order not found', 404);
  const allowed =
    actor.role === 'admin' ||
    (actor.role === 'customer' && order.customer_id === actor.id) ||
    (actor.role === 'restaurant' && order.restaurant_id === actor.id) ||
    (actor.role === 'rider' && order.rider_id === actor.id);
  if (!allowed)
    throw new AppError('FORBIDDEN', 'You cannot access this order', 403);
  return serializeOrder(order);
}

function canRequest(actor: Actor, order: OrderRow, next: OrderStatus): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role === 'restaurant')
    return (
      order.restaurant_id === actor.id &&
      ['ACCEPTED', 'READY', 'CANCELLED'].includes(next)
    );
  if (actor.role === 'rider')
    return (
      order.rider_id === actor.id && ['PICKED_UP', 'DELIVERED'].includes(next)
    );
  return (
    actor.role === 'customer' &&
    order.customer_id === actor.id &&
    next === 'CANCELLED' &&
    ['PLACED', 'ACCEPTED', 'CANCELLED'].includes(order.status)
  );
}

export async function changeOrderStatus(
  id: string,
  next: OrderStatus,
  actor: Actor,
) {
  const changed = await withTransaction(async (client) => {
    const order = await getOrder(client, id);
    if (!order) throw new AppError('NOT_FOUND', 'Order not found', 404);
    if (!canRequest(actor, order, next))
      throw new AppError(
        'FORBIDDEN',
        'You cannot make this status change',
        403,
      );
    if (order.status === next) return { order, changed: false };
    if (!legalTransitions[order.status]?.includes(next))
      throw new AppError(
        'ILLEGAL_TRANSITION',
        'Illegal order status transition',
        409,
        { from: order.status, to: next },
      );
    if (next === 'ACCEPTED' && order.payment_status !== 'PAID')
      throw new AppError(
        'PAYMENT_REQUIRED',
        'Payment is required before accepting the order',
        409,
      );
    if (next === 'PICKED_UP' && !order.rider_id)
      throw new AppError(
        'RIDER_REQUIRED',
        'An assigned rider is required',
        409,
      );
    const updated = await updateOrderStatus(client, id, order.status, next);
    if (!updated)
      throw new AppError(
        'ILLEGAL_TRANSITION',
        'Order status changed concurrently',
        409,
        { from: order.status, to: next },
      );
    await client.query(
      "INSERT INTO order_events (order_id, type, from_status, to_status) VALUES ($1, 'STATUS_CHANGED', $2, $3)",
      [id, order.status, next],
    );
    if (next === 'DELIVERED') {
      const events = await client.query<OrderEvent>(
        'SELECT type, from_status, to_status, at FROM order_events WHERE order_id = $1 ORDER BY at',
        [id],
      );
      await client.query(
        "UPDATE orders SET delay_reason = $2 WHERE id = $1 AND status = 'DELIVERED'",
        [id, classifyDelay(events.rows)],
      );
    }
    const riderId = ['CANCELLED', 'DELIVERED'].includes(next)
      ? await releaseRiderSlot(client, id)
      : null;
    return { order: updated, changed: true, riderId };
  });
  if (changed.changed) await redis.hset(`order:${id}:track`, 'status', next);
  if (changed.changed && next === 'READY') await enqueueDispatch(id);
  if (changed.riderId) await removeRiderOrderTracking(changed.riderId, id);
  return serializeOrder(changed.order);
}
