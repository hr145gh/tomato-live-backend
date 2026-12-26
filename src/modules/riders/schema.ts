import { z } from '@hono/zod-openapi';

export function normalizeRiderLocationBody(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const source = input as Record<string, unknown>;
  const lat = source.lat ?? source.latitude;
  const lng = source.lng ?? source.lon ?? source.long ?? source.longitude;
  return {
    lat: typeof lat === 'string' && lat.trim() !== '' ? Number(lat) : lat,
    lng: typeof lng === 'string' && lng.trim() !== '' ? Number(lng) : lng,
  };
}

const normalizedLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strip();

export const locationSchema = z.preprocess(normalizeRiderLocationBody, normalizedLocationSchema)
  .describe('Accepts lat/latitude and lng/lon/long/longitude as numbers or numeric strings.')
  .openapi('RiderLocation');

export const offersSchema = z.object({
  offers: z.array(z.object({ offer_id: z.uuid(), order_id: z.uuid() })),
}).openapi('RiderOffers');
