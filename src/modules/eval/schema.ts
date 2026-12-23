import { z } from '@hono/zod-openapi';

export const actorsRequestSchema = z
  .object({
    riders: z.number().int().min(0).max(500),
    restaurants: z.number().int().min(0).max(500),
    customers: z.number().int().min(0).max(500),
    near: z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    }),
    rider_capacity: z.number().int().positive(),
  })
  .openapi('EvalActorsRequest');

export const actorsResponseSchema = z
  .object({
    riders: z.array(
      z.object({
        id: z.string().uuid(),
        token: z.string(),
        capacity: z.number().int(),
      }),
    ),
    restaurants: z.array(
      z.object({ id: z.string().uuid(), token: z.string() }),
    ),
    customers: z.array(z.object({ id: z.string().uuid(), token: z.string() })),
  })
  .openapi('EvalActorsResponse');
