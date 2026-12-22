import { waitUntil } from '@vercel/functions';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { redis } from '../../lib/redis.js';

export const spikeRoutes = new Hono();

spikeRoutes.get('/api/_spike/geo', async (context) => {
  const key = 'spike:geo';
  await redis.del(key);
  await redis.geoadd(key, -73.9857, 40.7484, 'a', -73.98, 40.75, 'b', -74.1, 40.8, 'c');
  const results = await redis.call('GEOSEARCH', key, 'FROMLONLAT', '-73.9857', '40.7484', 'BYRADIUS', '5', 'km', 'ASC', 'WITHDIST');
  return context.json(results);
});

spikeRoutes.get('/api/_spike/after', (context) => {
  const started = new Date().toISOString();
  waitUntil(new Promise<void>((resolve) => setTimeout(resolve, 5_000)).then(() => redis.set('spike:after', new Date().toISOString())));
  return context.json({ started });
});

spikeRoutes.get('/api/_spike/after/result', async (context) => {
  const timestamp = await redis.get('spike:after');
  return context.json({ timestamp });
});

spikeRoutes.get('/api/_spike/sse', (context) => streamSSE(context, async (stream) => {
  const startedAt = Date.now();
  let eventId = 0;
  while (Date.now() - startedAt < 60_000) {
    await stream.writeSSE({ data: new Date().toISOString(), id: String(eventId) });
    eventId += 1;
    await stream.sleep(2_000);
  }
}));
