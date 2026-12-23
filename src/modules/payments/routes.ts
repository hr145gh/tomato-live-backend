import { createRoute } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { AppError } from '../../lib/errors.js';
import { processWebhook, verifySignature } from './service.js';
import { webhookResultSchema, webhookSchema } from './schema.js';

const webhookRoute = createRoute({
  method: 'post', path: '/api/payments/webhook', tags: ['Payments'], summary: 'Process a payment webhook',
  responses: {
    200: { description: 'Webhook accepted', content: { 'application/json': { schema: webhookResultSchema } } },
    400: { description: 'Invalid payload, timestamp, or amount' }, 401: { description: 'Invalid signature' }, 404: { description: 'Order not found' },
  },
});

export const paymentRoutes = createRouter();
paymentRoutes.openapi(webhookRoute, async (context) => {
  const rawBody = await context.req.text();
  verifySignature(context.req.header('X-Signature'), rawBody);
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Invalid request', 400, { fields: [{ path: '', message: 'Invalid JSON' }] });
  }
  const parsed = webhookSchema.safeParse(body);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 'Invalid request', 400, { fields: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) });
  return context.json({ status: await processWebhook(parsed.data) }, 200);
});
