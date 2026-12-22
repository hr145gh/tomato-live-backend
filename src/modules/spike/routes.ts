import { send } from '@vercel/queue';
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

spikeRoutes.get('/api/_spike/queue', async (context) => {
  const resultKey = 'spike:queue:result';
  await redis.del(resultKey);
  const message = await send('spike', { resultKey }, { delaySeconds: 10 });
  return context.json({ messageId: message.messageId });
});

spikeRoutes.get('/api/_spike/queue/result', async (context) => {
  const timestamp = await redis.get('spike:queue:result');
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
