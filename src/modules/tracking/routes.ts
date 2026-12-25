import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { trackOrder } from './service.js';
import { trackingParams, trackingQuery } from './schema.js';

const trackRoute = createRoute({
  method: 'get',
  path: '/api/orders/{id}/track',
  tags: ['Orders'],
  summary: 'Stream live order tracking updates',
  description: 'SSE events: snapshot, status, location, and eta. Pass a bearer token or the token query parameter.',
  request: { params: trackingParams, query: trackingQuery },
  responses: {
    200: {
      description: 'Server-sent tracking events',
      content: { 'text/event-stream': { schema: z.string() } },
    },
    401: { description: 'Missing or invalid token' },
    403: { description: 'Forbidden' },
    404: { description: 'Order not found' },
  },
});

export const trackingRoutes = createRouter();
trackingRoutes.openapi(trackRoute, async (context) => {
  const token = context.req.header('Authorization')?.startsWith('Bearer ')
    ? context.req.header('Authorization')?.slice(7)
    : context.req.valid('query').token;
  return trackOrder(context, context.req.valid('param').id, token);
});
