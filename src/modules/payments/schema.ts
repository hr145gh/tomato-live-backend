import { z } from '@hono/zod-openapi';

export function normalizeWebhookBody(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const source = input as Record<string, unknown>;
  const data = source.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return input;
  const paymentData = data as Record<string, unknown>;
  const amount = paymentData.amount;
  return {
    ...source,
    data: {
      ...paymentData,
      amount: typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : amount,
    },
  };
}

const normalizedWebhookSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({ order_id: z.uuid(), amount: z.number().finite().nonnegative() }).passthrough(),
}).passthrough().openapi('PaymentWebhook');

export const webhookSchema = z.preprocess(normalizeWebhookBody, normalizedWebhookSchema)
  .describe('data.amount accepts a number or numeric string.');

export const webhookResultSchema = z.object({ status: z.enum(['duplicate', 'ignored', 'processed']) }).openapi('PaymentWebhookResult');
