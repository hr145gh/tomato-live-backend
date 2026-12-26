import { z } from '@hono/zod-openapi';

type InputRecord = Record<string, unknown>;

function asRecord(value: unknown): InputRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as InputRecord
    : null;
}

function firstValue(source: InputRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (source[key] !== undefined) return source[key];
  }
  return undefined;
}

function coerceNumericString(value: unknown): unknown {
  return typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
}

function normalizeLocation(source: InputRecord): unknown {
  const supplied = firstValue(source, ['delivery', 'dropoff', 'delivery_location', 'location']);
  const point = supplied === undefined ? source : asRecord(supplied);
  if (!point) return supplied;
  const lat = firstValue(point, ['lat', 'latitude']);
  const lng = firstValue(point, ['lng', 'longitude', 'lon']);
  if (lat === undefined && lng === undefined) return undefined;
  return { lat: coerceNumericString(lat), lng: coerceNumericString(lng) };
}

export function normalizeCreateOrderBody(input: unknown): unknown {
  const source = asRecord(input);
  if (!source) return input;
  const restaurant = firstValue(source, ['restaurant_id', 'restaurantId', 'restaurant']);
  const restaurantRecord = asRecord(restaurant);
  const rawItems = source.items === undefined ? [] : source.items;
  const itemPriceGiven = Array.isArray(rawItems) && rawItems.some((item) => {
    const record = asRecord(item);
    return record !== null && ['price', 'unit_price', 'amount'].some((key) => record[key] !== undefined);
  });
  const items = Array.isArray(rawItems)
    ? rawItems.map((item) => {
      const record = asRecord(item);
      if (!record) return item;
      const qty = firstValue(record, ['qty', 'quantity', 'count']);
      const price = firstValue(record, ['price', 'unit_price', 'amount']);
      return {
        name: firstValue(record, ['name', 'item', 'title', 'id']),
        qty: coerceNumericString(qty === undefined ? 1 : qty),
        price: coerceNumericString(price === undefined ? 0 : price),
      };
    })
    : rawItems;
  const itemTotal = Array.isArray(items)
    ? items.reduce((sum, item) => {
      const record = asRecord(item);
      if (!record) return sum;
      return sum + Number(record.qty) * Number(record.price);
    }, 0)
    : 0;
  const bodyTotal = firstValue(source, ['total', 'amount', 'subtotal']) ?? 0;
  const total = coerceNumericString(itemPriceGiven ? itemTotal : bodyTotal);
  return {
    restaurant_id: restaurantRecord ? restaurantRecord.id : restaurant,
    items,
    delivery: normalizeLocation(source),
    total: typeof total === 'number' && Number.isFinite(total)
      ? Math.round((total + Number.EPSILON) * 100) / 100
      : total,
  };
}

const itemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  qty: z.number().int().positive().max(1000).default(1),
  price: z.number().finite().nonnegative().max(1_000_000).default(0),
}).strip();

const deliverySchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strip();

const normalizedOrderSchema = z.object({
  restaurant_id: z.uuid(),
  items: z.array(itemSchema).max(100).default([]),
  delivery: deliverySchema.optional(),
  total: z.number().finite().nonnegative(),
});

export const createOrderSchema = z.preprocess(normalizeCreateOrderBody, normalizedOrderSchema)
  .describe('Accepts restaurant_id/restaurantId/restaurant, item name and quantity/price aliases, and alternate delivery locations. If location is omitted, the restaurant location is used.')
  .openapi('CreateOrderRequest');

export function normalizeStatusBody(input: unknown): unknown {
  const source = asRecord(input);
  if (!source || typeof source.status !== 'string') return input;
  return { ...source, status: source.status.toUpperCase() };
}

export const statusRequestSchema = z.preprocess(normalizeStatusBody, z.object({
  status: z.enum(['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
})).describe('The status value is case-insensitive.').openapi('UpdateOrderStatusRequest');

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
