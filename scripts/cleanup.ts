import { pool, withTransaction } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';

if (!process.argv.slice(2).includes('--yes')) {
  console.error('Refusing to clean data without the --yes argument.');
  process.exitCode = 1;
} else {
  try {
    const changes = await withTransaction(async (client) => {
      const offers = await client.query(
        "UPDATE offers SET status = 'CANCELLED' WHERE status = 'PENDING' RETURNING id",
      );
      const orders = await client.query<{ id: string; status: string }>(
        "UPDATE orders SET status = 'CANCELLED', updated_at = now() WHERE status IN ('PLACED', 'ACCEPTED', 'READY') RETURNING id, status",
      );
      for (const order of orders.rows) {
        await client.query(
          "INSERT INTO order_events (order_id, type, from_status, to_status) VALUES ($1, 'STATUS_CHANGED', $2, 'CANCELLED')",
          [order.id, order.status],
        );
      }
      const riders = await client.query(
        'UPDATE riders SET active_orders = 0 WHERE active_orders <> 0 RETURNING user_id',
      );
      return { offers: offers.rowCount ?? 0, orders: orders.rowCount ?? 0, riders: riders.rowCount ?? 0 };
    });

    const redisKeys = ['jobs:due', 'dispatch:attempts', 'dispatch:safety-lock', 'riders:geo', 'riders:lastseen'];
    const redisKeysDeleted = await redis.del(...redisKeys);
    console.log(`Pending offers cancelled: ${changes.offers}`);
    console.log(`Orders cancelled: ${changes.orders}`);
    console.log(`Rider active-order counters reset: ${changes.riders}`);
    console.log(`Redis keys deleted: ${redisKeysDeleted} of ${redisKeys.length}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Cleanup failed');
    process.exitCode = 1;
  } finally {
    await redis.quit();
    await pool.end();
  }
}
