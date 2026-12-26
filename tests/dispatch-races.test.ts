import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import { acceptOffer, dispatchOrder, expireOffer } from '../src/modules/dispatch/service.js';
import { changeOrderStatus } from '../src/modules/orders/service.js';

type Fixture = {
  orderId: string;
  customerId: string;
  restaurantId: string;
};

type Rider = { id: string; capacity: number };

const orderIds: string[] = [];
const customerIds: string[] = [];
const restaurantIds: string[] = [];
const riderIds: string[] = [];
const allUserIds: string[] = [];
let safeEnvironment = false;

function assertSafeEnvironment(): void {
  if (process.env.ALLOW_DESTRUCTIVE !== 'true')
    throw new Error('Dispatch race tests require ALLOW_DESTRUCTIVE=true');
  const redisUrl = process.env.REDIS_URL ?? '';
  if (!redisUrl.includes('localhost') && !redisUrl.includes('127.0.0.1'))
    throw new Error('Dispatch race tests require Redis on localhost or 127.0.0.1');
}

async function createUser(role: 'customer' | 'restaurant' | 'rider'): Promise<string> {
  const id = randomUUID();
  allUserIds.push(id);
  if (role === 'customer') customerIds.push(id);
  if (role === 'restaurant') restaurantIds.push(id);
  if (role === 'rider') riderIds.push(id);
  await pool.query('INSERT INTO users (id, role, name) VALUES ($1, $2, $3)', [id, role, `dispatch-test-${id}`]);
  return id;
}

async function createFixture(): Promise<Fixture> {
  const customerId = await createUser('customer');
  const restaurantId = await createUser('restaurant');
  await pool.query('INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, $2, $3, $4)', [restaurantId, `dispatch-test-${restaurantId}`, 12, 77]);
  const orderId = randomUUID();
  orderIds.push(orderId);
  await pool.query(
    `INSERT INTO orders
       (id, customer_id, restaurant_id, status, payment_status, total, items, dropoff_lat, dropoff_lng, idempotency_key, request_hash)
     VALUES ($1, $2, $3, 'READY', 'PAID', 100, '[]'::jsonb, 12.01, 77.01, $4, $5)`,
    [orderId, customerId, restaurantId, randomUUID(), randomUUID()],
  );
  return { orderId, customerId, restaurantId };
}

async function createRider(capacity: number): Promise<Rider> {
  const id = await createUser('rider');
  await pool.query('INSERT INTO riders (user_id, capacity) VALUES ($1, $2)', [id, capacity]);
  return { id, capacity };
}

async function createOffer(orderId: string, riderId: string, expiresAt = new Date(Date.now() + 60_000)): Promise<string> {
  const result = await pool.query<{ id: string }>(
    "INSERT INTO offers (order_id, rider_id, status, expires_at) VALUES ($1, $2, 'PENDING', $3) RETURNING id",
    [orderId, riderId, expiresAt],
  );
  return result.rows[0].id;
}

async function assertInvariants(): Promise<void> {
  if (orderIds.length) {
    const accepted = await pool.query(
      `SELECT order_id FROM offers WHERE order_id = ANY($1::uuid[]) AND status = 'ACCEPTED'
       GROUP BY order_id HAVING count(*) > 1`,
      [orderIds],
    );
    expect(accepted.rows, 'an order must not have multiple accepted offers').toEqual([]);
  }
  if (riderIds.length) {
    const overCapacity = await pool.query(
      'SELECT user_id FROM riders WHERE user_id = ANY($1::uuid[]) AND active_orders > capacity',
      [riderIds],
    );
    expect(overCapacity.rows, 'test riders must stay within capacity').toEqual([]);
  }
}

beforeAll(async () => {
  assertSafeEnvironment();
  safeEnvironment = true;
  await pool.query('SELECT 1');
  await redis.ping();
});

afterEach(async () => {
  await assertInvariants();
});

afterAll(async () => {
  if (!safeEnvironment) return;
  if (orderIds.length) {
    await pool.query('DELETE FROM order_events WHERE order_id = ANY($1::uuid[])', [orderIds]);
    await pool.query('DELETE FROM offers WHERE order_id = ANY($1::uuid[])', [orderIds]);
    await pool.query('DELETE FROM payments WHERE order_id = ANY($1::uuid[])', [orderIds]);
    await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [orderIds]);
    await redis.del(...orderIds.map((id) => `order:${id}:track`));
  }
  if (riderIds.length) {
    const pipeline = redis.pipeline();
    for (const riderId of riderIds) {
      pipeline.zrem('riders:geo', riderId);
      pipeline.zrem('riders:lastseen', riderId);
      pipeline.del(`rider:${riderId}:orders`);
    }
    await pipeline.exec();
    await pool.query('DELETE FROM riders WHERE user_id = ANY($1::uuid[])', [riderIds]);
  }
  if (restaurantIds.length)
    await pool.query('DELETE FROM restaurants WHERE user_id = ANY($1::uuid[])', [restaurantIds]);
  if (allUserIds.length)
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [allUserIds]);
  await redis.quit();
  await pool.end();
});

describe('dispatch races', () => {
  it('accepting the same offer ten times assigns one rider and reserves one slot', async () => {
    // This proves idempotent parallel acceptance cannot reserve the slot twice.
    const fixture = await createFixture();
    const rider = await createRider(2);
    const offerId = await createOffer(fixture.orderId, rider.id);
    await Promise.allSettled(Array.from({ length: 10 }, () => acceptOffer(offerId, rider.id)));

    const order = await pool.query<{ rider_id: string | null }>('SELECT rider_id FROM orders WHERE id = $1', [fixture.orderId]);
    const count = await pool.query<{ count: string }>("SELECT count(*) FROM offers WHERE order_id = $1 AND status = 'ACCEPTED'", [fixture.orderId]);
    const active = await pool.query<{ active_orders: number }>('SELECT active_orders FROM riders WHERE user_id = $1', [rider.id]);
    expect(order.rows[0].rider_id).toBe(rider.id);
    expect(Number(count.rows[0].count)).toBe(1);
    expect(active.rows[0].active_orders).toBe(1);
  });

  it('accepts only two of five offers for a rider with capacity two', async () => {
    // This proves concurrent accepts obey the rider capacity update.
    const rider = await createRider(2);
    const orders = await Promise.all(Array.from({ length: 5 }, () => createFixture()));
    const offers = await Promise.all(orders.map((order) => createOffer(order.orderId, rider.id)));
    const results = await Promise.allSettled(offers.map((offerId) => acceptOffer(offerId, rider.id)));
    const failed = results.filter((result) => result.status === 'rejected');
    const active = await pool.query<{ active_orders: number }>('SELECT active_orders FROM riders WHERE user_id = $1', [rider.id]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    expect(failed).toHaveLength(3);
    expect(failed.every((result) => result.status === 'rejected' && result.reason.code === 'RIDER_AT_CAPACITY')).toBe(true);
    expect(active.rows[0].active_orders).toBe(2);
  });

  it('rejects an offer after expires_at without assigning its rider', async () => {
    // This proves an expired offer cannot assign an order.
    const fixture = await createFixture();
    const rider = await createRider(1);
    const offerId = await createOffer(fixture.orderId, rider.id, new Date(Date.now() - 1000));

    await expect(acceptOffer(offerId, rider.id)).rejects.toMatchObject({ code: 'OFFER_EXPIRED' });
    const order = await pool.query<{ rider_id: string | null }>('SELECT rider_id FROM orders WHERE id = $1', [fixture.orderId]);
    expect(order.rows[0].rider_id).toBeNull();
  });

  it('races accept and expiry twenty times without assignment and expiration both winning', async () => {
    // This proves accept and expire cannot leave an assigned order with an expired offer.
    for (let index = 0; index < 20; index += 1) {
      const fixture = await createFixture();
      const rider = await createRider(1);
      const offerId = await createOffer(fixture.orderId, rider.id, new Date(Date.now() + 20));
      await new Promise((resolve) => setTimeout(resolve, 15));
      await Promise.allSettled([acceptOffer(offerId, rider.id), expireOffer(offerId)]);

      const state = await pool.query<{ status: string; rider_id: string | null }>(
        `SELECT f.status, o.rider_id FROM offers f JOIN orders o ON o.id = f.order_id WHERE f.id = $1`,
        [offerId],
      );
      expect(state.rows[0].rider_id && state.rows[0].status === 'EXPIRED').toBe(false);
      const assignedRiders = await pool.query<{ count: string }>(
        "SELECT count(DISTINCT rider_id) FROM offers WHERE order_id = $1 AND status = 'ACCEPTED'",
        [fixture.orderId],
      );
      expect(Number(assignedRiders.rows[0].count)).toBeLessThanOrEqual(1);
    }
  });

  it('creates one pending offer when dispatch runs twenty times concurrently', async () => {
    // This proves parallel dispatch attempts are constrained by the live-offer index.
    const fixture = await createFixture();
    const riders = await Promise.all(Array.from({ length: 3 }, () => createRider(2)));
    const now = Math.floor(Date.now() / 1000);
    const pipeline = redis.pipeline();
    riders.forEach((rider, index) => {
      pipeline.geoadd('riders:geo', 77 + index * 0.001, 12 + index * 0.001, rider.id);
      pipeline.zadd('riders:lastseen', now, rider.id);
    });
    await pipeline.exec();

    await Promise.all(Array.from({ length: 20 }, () => dispatchOrder(fixture.orderId)));
    const pending = await pool.query<{ count: string }>("SELECT count(*) FROM offers WHERE order_id = $1 AND status = 'PENDING'", [fixture.orderId]);
    expect(Number(pending.rows[0].count)).toBe(1);
  });

  it('cancelling an order with a pending offer prevents acceptance', async () => {
    // This proves cancellation closes a pending offer before it can reserve capacity.
    const fixture = await createFixture();
    const rider = await createRider(1);
    const offerId = await createOffer(fixture.orderId, rider.id);

    await changeOrderStatus(fixture.orderId, 'CANCELLED', { id: fixture.restaurantId, role: 'restaurant' });
    await expect(acceptOffer(offerId, rider.id)).rejects.toMatchObject({ code: 'OFFER_EXPIRED' });
    const active = await pool.query<{ active_orders: number }>('SELECT active_orders FROM riders WHERE user_id = $1', [rider.id]);
    expect(active.rows[0].active_orders).toBe(0);
  });
});
