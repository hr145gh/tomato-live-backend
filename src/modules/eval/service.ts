import { withTransaction } from '../../lib/db.js';
import { redis } from '../../lib/redis.js';
import { createToken } from '../auth/service.js';
import type { z } from 'zod';
import type { actorsRequestSchema } from './schema.js';

type ActorsRequest = z.infer<typeof actorsRequestSchema>;
type Actor = { id: string; token: string };

function nearbyPoint(
  lat: number,
  lng: number,
  radiusKm: number,
): { lat: number; lng: number } {
  const distance = Math.sqrt(Math.random()) * radiusKm;
  const angle = Math.random() * Math.PI * 2;
  return {
    lat: lat + (distance * Math.cos(angle)) / 111,
    lng:
      lng +
      (distance * Math.sin(angle)) / (111 * Math.cos((lat * Math.PI) / 180)),
  };
}

async function createUsers(
  count: number,
  role: 'rider' | 'restaurant' | 'customer',
  input: ActorsRequest,
): Promise<Actor[]> {
  return withTransaction(async (client) => {
    const actors: Actor[] = [];
    for (let index = 0; index < count; index += 1) {
      const user = await client.query<{ id: string }>(
        'INSERT INTO users (role, name) VALUES ($1, $2) RETURNING id',
        [role, `eval-${role}-${index + 1}`],
      );
      const id = user.rows[0].id;
      if (role === 'rider')
        await client.query(
          'INSERT INTO riders (user_id, capacity) VALUES ($1, $2)',
          [id, input.rider_capacity],
        );
      if (role === 'restaurant') {
        const point = nearbyPoint(input.near.lat, input.near.lng, 1.5);
        await client.query(
          'INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, $2, $3, $4)',
          [id, `eval-restaurant-${index + 1}`, point.lat, point.lng],
        );
      }
      actors.push({ id, token: await createToken(id, role) });
    }
    return actors;
  });
}

export async function createActors(input: ActorsRequest) {
  const riders = await createUsers(input.riders, 'rider', input);
  const restaurants = await createUsers(input.restaurants, 'restaurant', input);
  const customers = await createUsers(input.customers, 'customer', input);
  const now = Date.now();
  for (const rider of riders) {
    const point = nearbyPoint(input.near.lat, input.near.lng, 2);
    await redis.geoadd('riders:geo', point.lng, point.lat, rider.id);
    await redis.set(`riders:lastseen:${rider.id}`, String(now));
  }
  return {
    riders: riders.map((rider) => ({
      ...rider,
      capacity: input.rider_capacity,
    })),
    restaurants,
    customers,
  };
}
