import { pool } from '../../lib/db.js';
import type { PoolClient } from 'pg';

export type OrderRow = {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: string;
  payment_status: string;
  total: string;
  items: unknown;
  dropoff_lat: number;
  dropoff_lng: number;
  idempotency_key: string;
  request_hash: string;
  created_at: Date;
  updated_at: Date;
};

export async function getRestaurantLocation(
  client: PoolClient,
  restaurantId: string,
): Promise<{ lat: number; lng: number } | null> {
  const result = await client.query<{ lat: number; lng: number }>(
    'SELECT lat, lng FROM restaurants WHERE user_id = $1',
    [restaurantId],
  );
  return result.rows[0] ?? null;
}

export async function insertOrder(
  client: PoolClient,
  values: {
    customerId: string;
    restaurantId: string;
    total: number;
    items: unknown;
    lat: number;
    lng: number;
    key: string;
    hash: string;
  },
): Promise<OrderRow | null> {
  const result = await client.query<OrderRow>(
    `INSERT INTO orders (customer_id, restaurant_id, status, payment_status, total, items, dropoff_lat, dropoff_lng, idempotency_key, request_hash)
     VALUES ($1, $2, 'PLACED', 'PENDING', $3, $4, $5, $6, $7, $8)
     ON CONFLICT (customer_id, idempotency_key) DO NOTHING RETURNING *`,
    [
      values.customerId,
      values.restaurantId,
      values.total,
      JSON.stringify(values.items),
      values.lat,
      values.lng,
      values.key,
      values.hash,
    ],
  );
  return result.rows[0] ?? null;
}

export async function getIdempotentOrder(
  client: PoolClient,
  customerId: string,
  key: string,
): Promise<OrderRow | null> {
  const result = await client.query<OrderRow>(
    'SELECT * FROM orders WHERE customer_id = $1 AND idempotency_key = $2',
    [customerId, key],
  );
  return result.rows[0] ?? null;
}

export async function getOrder(
  client: PoolClient,
  id: string,
): Promise<OrderRow | null> {
  const result = await client.query<OrderRow>(
    'SELECT * FROM orders WHERE id = $1',
    [id],
  );
  return result.rows[0] ?? null;
}

export async function getOrderById(id: string): Promise<OrderRow | null> {
  const result = await pool.query<OrderRow>(
    'SELECT * FROM orders WHERE id = $1',
    [id],
  );
  return result.rows[0] ?? null;
}

export async function updateOrderStatus(
  client: PoolClient,
  id: string,
  current: string,
  next: string,
): Promise<OrderRow | null> {
  const result = await client.query<OrderRow>(
    'UPDATE orders SET status = $3, updated_at = now() WHERE id = $1 AND status = $2 RETURNING *',
    [id, current, next],
  );
  return result.rows[0] ?? null;
}
