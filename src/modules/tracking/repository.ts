import { pool } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';

export type TrackingOrder = {
  status: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  restaurant_lat: number;
  restaurant_lng: number;
  dropoff_lat: number;
  dropoff_lng: number;
};

export async function getTrackingOrder(id: string): Promise<TrackingOrder> {
  const result = await pool.query<TrackingOrder>(
    `SELECT o.status, o.customer_id, o.restaurant_id, o.rider_id,
       r.lat AS restaurant_lat, r.lng AS restaurant_lng,
       o.dropoff_lat, o.dropoff_lng
     FROM orders o JOIN restaurants r ON r.user_id = o.restaurant_id
     WHERE o.id = $1`,
    [id],
  );
  const order = result.rows[0];
  if (!order) throw new AppError('NOT_FOUND', 'Order not found', 404);
  return order;
}

export async function getOrderStatus(id: string): Promise<string | null> {
  const result = await pool.query<{ status: string }>(
    'SELECT status FROM orders WHERE id = $1',
    [id],
  );
  return result.rows[0]?.status ?? null;
}
