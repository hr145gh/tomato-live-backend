import { createHmac, timingSafeEqual } from 'node:crypto';
import { withTransaction } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { config } from '../../config.js';
import type { z } from 'zod';
import type { webhookSchema } from './schema.js';

type WebhookEvent = z.infer<typeof webhookSchema>;

export function verifySignature(header: string | undefined, rawBody: string): void {
  const match = header?.match(/^t=(\d+),v1=([a-fA-F0-9]+)$/);
  if (!match) throw new AppError('INVALID_SIGNATURE', 'Invalid webhook signature', 401);
  const timestamp = Number(match[1]);
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300)
    throw new AppError('STALE_TIMESTAMP', 'Webhook timestamp is outside the allowed window', 400);
  const expected = Buffer.from(createHmac('sha256', config.WEBHOOK_SECRET).update(`${match[1]}.${rawBody}`).digest('hex'), 'hex');
  const provided = Buffer.from(match[2], 'hex');
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided))
    throw new AppError('INVALID_SIGNATURE', 'Invalid webhook signature', 401);
}

export async function processWebhook(event: WebhookEvent): Promise<'duplicate' | 'ignored' | 'processed'> {
  return withTransaction(async (client) => {
    const inserted = await client.query('INSERT INTO processed_webhooks (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id', [event.id]);
    if (!inserted.rowCount) return 'duplicate';
    if (event.type !== 'payment.succeeded') return 'ignored';

    const result = await client.query<{ id: string; status: string; total: string }>(
      'SELECT id, status, total FROM orders WHERE id = $1 FOR UPDATE', [event.data.order_id],
    );
    const order = result.rows[0];
    if (!order) throw new AppError('NOT_FOUND', 'Order not found', 404);
    if (Number(order.total) !== event.data.amount)
      throw new AppError('AMOUNT_MISMATCH', 'Payment amount does not match order total', 400);

    await client.query("INSERT INTO payments (order_id, amount, status) VALUES ($1, $2, 'SUCCEEDED')", [order.id, event.data.amount]);
    const nextStatus = order.status === 'PLACED' ? 'ACCEPTED' : order.status;
    await client.query("UPDATE orders SET payment_status = 'PAID', status = $2, updated_at = now() WHERE id = $1", [order.id, nextStatus]);
    await client.query("INSERT INTO order_events (order_id, type, meta) VALUES ($1, 'PAYMENT_SUCCEEDED', $2)", [order.id, JSON.stringify({ event_id: event.id, amount: event.data.amount })]);
    if (nextStatus !== order.status)
      await client.query("INSERT INTO order_events (order_id, type, from_status, to_status) VALUES ($1, 'STATUS_CHANGED', $2, $3)", [order.id, order.status, nextStatus]);
    return 'processed';
  });
}
