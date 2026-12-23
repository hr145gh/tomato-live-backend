import { z } from '@hono/zod-openapi';

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).openapi('RiderLocation');

export const offersSchema = z.object({
  offers: z.array(z.object({ offer_id: z.uuid(), order_id: z.uuid() })),
}).openapi('RiderOffers');
