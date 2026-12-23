import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth, type AuthVariables } from '../auth/middleware.js';
import { listPendingOffers, updateRiderLocation } from './service.js';
import { locationSchema, offersSchema } from './schema.js';

const idParams = { params: z.object({ id: z.uuid() }) };
const locationRoute = createRoute({
  method: 'post', path: '/api/riders/{id}/location', tags: ['Riders'], summary: 'Update rider location',
  request: { ...idParams, body: { required: true, content: { 'application/json': { schema: locationSchema } } } },
  responses: { 204: { description: 'Location updated' }, 400: { description: 'Invalid coordinates' }, 403: { description: 'Forbidden' } },
});
const offersRoute = createRoute({
  method: 'get', path: '/api/riders/{id}/offers', tags: ['Riders'], summary: 'List pending rider offers',
  request: idParams,
  responses: { 200: { description: 'Pending offers', content: { 'application/json': { schema: offersSchema } } }, 403: { description: 'Forbidden' } },
});

export const riderRoutes = createRouter<{ Variables: AuthVariables }>();
riderRoutes.use('/api/riders/*', requireAuth);
riderRoutes.openapi(locationRoute, async (context) => {
  const auth = context.get('auth');
  if (auth.role !== 'rider' || auth.sub !== context.req.valid('param').id)
    throw new AppError('FORBIDDEN', 'Rider access required', 403);
  await updateRiderLocation(auth.sub, context.req.valid('json'));
  return context.body(null, 204);
});
riderRoutes.openapi(offersRoute, async (context) => {
  const auth = context.get('auth');
  if (auth.role !== 'rider' || auth.sub !== context.req.valid('param').id)
    throw new AppError('FORBIDDEN', 'Rider access required', 403);
  return context.json({ offers: await listPendingOffers(auth.sub) }, 200);
});
