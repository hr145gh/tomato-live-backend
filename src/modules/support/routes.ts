import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth, type AuthVariables } from '../auth/middleware.js';
import { askSupport } from './service.js';
import { supportAnswerSchema, supportAskSchema } from './schema.js';

const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().nullable() }),
});

const askRoute = createRoute({
  method: 'post',
  path: '/api/support/ask',
  tags: ['Support'],
  summary: 'Ask a question about an order',
  request: {
    body: { required: true, content: { 'application/json': { schema: supportAskSchema } } },
  },
  responses: {
    200: { description: 'Grounded support answer', content: { 'application/json': { schema: supportAnswerSchema } } },
    400: { description: 'Invalid request', content: { 'application/json': { schema: errorSchema } } },
    401: { description: 'Unauthorized' },
    403: { description: 'Forbidden' },
    404: { description: 'Order not found' },
  },
});

export const supportRoutes = createRouter<{ Variables: AuthVariables }>();
supportRoutes.use('/api/support/ask', requireAuth);
supportRoutes.openapi(askRoute, async (context) => {
  const auth = context.get('auth');
  if (auth.role !== 'customer' && auth.role !== 'admin')
    throw new AppError('FORBIDDEN', 'Only customers and admins can ask support questions', 403);
  const input = context.req.valid('json');
  return context.json(await askSupport(input.question, input.order_id, { id: auth.sub, role: auth.role }), 200);
});
