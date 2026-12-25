import { z } from '@hono/zod-openapi';

export const trackingParams = z.object({ id: z.uuid() });
export const trackingQuery = z.object({ token: z.string().optional() });
export const trackingEvent = z.object({
  status: z.string(),
  rider_lat: z.number().nullable().optional(),
  rider_lng: z.number().nullable().optional(),
  eta_seconds: z.number(),
  eta_minutes: z.number(),
});
