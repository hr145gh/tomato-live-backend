import { describe, expect, it } from 'vitest';
import { createOrderSchema, statusRequestSchema } from '../src/modules/orders/schema.js';
import { webhookSchema } from '../src/modules/payments/schema.js';
import { locationSchema } from '../src/modules/riders/schema.js';
import { supportAskSchema } from '../src/modules/support/schema.js';

const restaurantId = '5a4dfd79-86a1-43e5-9896-8c73d96c9572';

describe('request compatibility normalization', () => {
  it('normalizes order, item, and delivery aliases and computes item total', () => {
    const order = createOrderSchema.parse({
      restaurant: { id: restaurantId },
      items: [{ title: 'Soup', count: '2', unit_price: '3.45' }],
      location: { latitude: '25.6', longitude: '85.1' },
    });

    expect(order).toEqual({
      restaurant_id: restaurantId,
      items: [{ name: 'Soup', qty: 2, price: 3.45 }],
      delivery: { lat: 25.6, lng: 85.1 },
      total: 6.9,
    });
  });

  it('allows missing items and location and uses numeric body total', () => {
    expect(createOrderSchema.parse({ restaurantId, subtotal: '12.345' })).toEqual({
      restaurant_id: restaurantId,
      items: [],
      delivery: undefined,
      total: 12.35,
    });
  });

  it('normalizes rider coordinate aliases and numeric strings', () => {
    expect(locationSchema.parse({ latitude: '25.6', long: '85.1' })).toEqual({ lat: 25.6, lng: 85.1 });
  });

  it('normalizes status case', () => {
    expect(statusRequestSchema.parse({ status: 'picked_up' })).toEqual({ status: 'PICKED_UP' });
  });

  it('coerces a webhook amount string', () => {
    expect(webhookSchema.parse({ id: 'evt-1', type: 'payment.succeeded', data: { order_id: restaurantId, amount: '12.50' } }).data.amount).toBe(12.5);
  });

  it('normalizes support question and order aliases', () => {
    expect(supportAskSchema.parse({ prompt: 'Where is it?', orderId: restaurantId })).toEqual({
      question: 'Where is it?',
      order_id: restaurantId,
    });
  });
});
