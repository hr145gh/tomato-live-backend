import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { requireAuthOrQueryToken, type AuthVariables } from '../auth/middleware.js';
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

export const trackingRoutes = createRouter<{ Variables: AuthVariables }>();
trackingRoutes.use('/api/orders/:id/track', requireAuthOrQueryToken);
trackingRoutes.openapi(trackRoute, async (context) => {
  const auth = context.get('auth');
  return trackOrder(context, context.req.valid('param').id, {
    id: auth.sub,
    role: auth.role,
  });
});
