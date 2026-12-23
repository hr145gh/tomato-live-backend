import { z } from '@hono/zod-openapi';

export const webhookSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({ order_id: z.uuid(), amount: z.number().finite().nonnegative() }).passthrough(),
}).passthrough().openapi('PaymentWebhook');

export const webhookResultSchema = z.object({ status: z.enum(['duplicate', 'ignored', 'processed']) }).openapi('PaymentWebhookResult');
