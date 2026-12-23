import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth, type AuthVariables } from '../auth/middleware.js';
import { changeOrderStatus, createOrder, readOrder } from './service.js';
import {
  createOrderSchema,
  orderResponseSchema,
  statusRequestSchema,
} from './schema.js';

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().nullable(),
  }),
});
const idParam = z.object({ id: z.uuid() });
const createRouteDefinition = createRoute({
  method: 'post',
  path: '/api/orders',
  tags: ['Orders'],
  summary: 'Create an order',
  request: {
    headers: z.object({ 'Idempotency-Key': z.string().min(1) }),
    body: {
      required: true,
      content: { 'application/json': { schema: createOrderSchema } },
    },
  },
  responses: {
    201: {
      description: 'Order created',
      content: { 'application/json': { schema: orderResponseSchema } },
    },
    200: {
      description: 'Existing idempotent order',
      content: { 'application/json': { schema: orderResponseSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: errorSchema } },
    },
    403: { description: 'Forbidden' },
    404: { description: 'Restaurant not found' },
    422: { description: 'Idempotency key reused' },
  },
});
const getRouteDefinition = createRoute({
  method: 'get',
  path: '/api/orders/{id}',
  tags: ['Orders'],
  summary: 'Get an order',
  request: { params: idParam },
  responses: {
    200: {
      description: 'Order details',
      content: { 'application/json': { schema: orderResponseSchema } },
    },
    403: { description: 'Forbidden' },
    404: { description: 'Order not found' },
  },
});
const statusRouteDefinition = createRoute({
  method: 'post',
  path: '/api/orders/{id}/status',
  tags: ['Orders'],
  summary: 'Change order status',
  request: {
    params: idParam,
    body: {
      required: true,
      content: { 'application/json': { schema: statusRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated order',
      content: { 'application/json': { schema: orderResponseSchema } },
    },
    403: { description: 'Forbidden' },
    404: { description: 'Order not found' },
    409: {
      description: 'Illegal transition or payment required',
      content: { 'application/json': { schema: errorSchema } },
    },
  },
});

export const orderRoutes = createRouter<{ Variables: AuthVariables }>();
orderRoutes.use('/api/orders', requireAuth);
orderRoutes.use('/api/orders/*', requireAuth);
orderRoutes.openapi(createRouteDefinition, async (context) => {
  if (context.get('auth').role !== 'customer')
    throw new AppError('FORBIDDEN', 'Only customers can create orders', 403);
  const key = context.req.header('Idempotency-Key');
  if (!key)
    throw new AppError(
      'VALIDATION_ERROR',
      'Idempotency-Key header is required',
      400,
      [{ field: 'Idempotency-Key', message: 'Required' }],
    );
  return context.json(
    await createOrder(context.get('auth').sub, key, context.req.valid('json')),
    201,
  );
});
orderRoutes.openapi(getRouteDefinition, async (context) =>
  context.json(
    await readOrder(context.req.valid('param').id, {
      id: context.get('auth').sub,
      role: context.get('auth').role,
    }),
    200,
  ),
);
orderRoutes.openapi(statusRouteDefinition, async (context) =>
  context.json(
    await changeOrderStatus(
      context.req.valid('param').id,
      context.req.valid('json').status,
      { id: context.get('auth').sub, role: context.get('auth').role },
    ),
    200,
  ),
);
