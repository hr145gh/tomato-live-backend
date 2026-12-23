import { z } from '@hono/zod-openapi';

export const createOrderSchema = z
  .object({
    restaurant_id: z.uuid(),
    items: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(200),
            qty: z.number().int().positive().max(1000),
            price: z.number().positive().max(1_000_000),
          })
          .strip(),
      )
      .min(1)
      .max(100),
    delivery: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      })
      .strip(),
  })
  .strip()
  .openapi('CreateOrderRequest');

export const statusRequestSchema = z
  .object({
    status: z.enum([
      'PLACED',
      'ACCEPTED',
      'READY',
      'PICKED_UP',
      'DELIVERED',
      'CANCELLED',
    ]),
  })
  .openapi('UpdateOrderStatusRequest');
export type CreateOrder = z.infer<typeof createOrderSchema>;
export type OrderStatus = z.infer<typeof statusRequestSchema>['status'];

export const orderResponseSchema = z
  .object({
    id: z.uuid(),
    status: z.string(),
    total: z.number(),
    payment_status: z.string(),
    rider_id: z.uuid().nullable(),
    restaurant_id: z.uuid(),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .openapi('OrderResponse');
