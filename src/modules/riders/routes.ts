import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createRouter } from '../../lib/router.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth, type AuthVariables } from '../auth/middleware.js';
import { listPendingOffers, updateRiderLocation } from './service.js';
import { locationSchema, offersSchema } from './schema.js';
import { acceptOffer, addAcceptedOrderTracking } from '../dispatch/service.js';
import { triggerDrainForRider } from '../dispatch/queue.js';
import { serializeOrder } from '../orders/service.js';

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
const acceptRoute = createRoute({
  method: 'post', path: '/api/riders/{id}/offers/{offerId}/accept', tags: ['Riders'], summary: 'Accept an offer',
  request: { params: z.object({ id: z.uuid(), offerId: z.uuid() }) },
  responses: { 200: { description: 'Assigned order', content: { 'application/json': { schema: z.object({ id: z.uuid(), status: z.string(), total: z.number(), payment_status: z.string(), rider_id: z.uuid().nullable(), restaurant_id: z.uuid(), created_at: z.string(), updated_at: z.string() }) } } }, 403: { description: 'Forbidden' }, 404: { description: 'Offer not found' }, 409: { description: 'Offer expired, rider full, or order assigned' } },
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
  triggerDrainForRider();
  return context.json({ offers: await listPendingOffers(auth.sub) }, 200);
});
riderRoutes.openapi(acceptRoute, async (context) => {
  const auth = context.get('auth');
  const { id, offerId } = context.req.valid('param');
  if (auth.role !== 'rider' || auth.sub !== id)
    throw new AppError('FORBIDDEN', 'Rider access required', 403);
  const accepted = await acceptOffer(offerId, id);
  if (accepted.order) {
    if (accepted.order.rider_id === id) await addAcceptedOrderTracking(id, accepted.order.id);
    return context.json(serializeOrder(accepted.order), 200);
  }
  throw new AppError('INTERNAL_ERROR', 'Could not load accepted order', 500);
});
