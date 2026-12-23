import { pool } from '../../lib/db.js';

export async function getPendingOffers(riderId: string) {
  const result = await pool.query<{ offer_id: string; order_id: string }>(
    `SELECT id AS offer_id, order_id FROM offers
     WHERE rider_id = $1 AND status = 'PENDING' AND expires_at > now()
     ORDER BY created_at ASC`,
    [riderId],
  );
  return result.rows;
}
