import { randomUUID } from 'node:crypto';
import { withTransaction } from '../../lib/db.js';
import { redis } from '../../lib/redis.js';
import { createToken, type Role } from '../auth/service.js';
import type { z } from 'zod';
import type { actorsRequestSchema } from './schema.js';

type ActorsRequest = z.infer<typeof actorsRequestSchema>;
type Actor = { id: string; role: Role; name: string; token: string };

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

function makeActors(
  count: number,
  role: 'rider' | 'restaurant' | 'customer',
): Actor[] {
  return Array.from({ length: count }, (_, index) => ({
    id: randomUUID(),
    role,
    name: `eval-${role}-${index + 1}`,
    token: '',
  }));
}

export async function createActors(input: ActorsRequest) {
  const riders = makeActors(input.riders, 'rider');
  const restaurants = makeActors(input.restaurants, 'restaurant').map((actor) => ({
    ...actor,
    point: nearbyPoint(input.near.lat, input.near.lng, 1.5),
  }));
  const customers = makeActors(input.customers, 'customer');
  const allActors = [...riders, ...restaurants, ...customers];
  const tokens = await Promise.all(allActors.map((actor) => createToken(actor.id, actor.role)));
  allActors.forEach((actor, index) => {
    actor.token = tokens[index];
  });

  await withTransaction(async (client) => {
    const users = [...riders, ...restaurants, ...customers];
    // Batching inserts keeps large evaluation requests from paying per-row database round trips.
    await client.query(
      `INSERT INTO users (id, role, name)
       SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[]) AS input(id, role, name)`,
      [users.map((actor) => actor.id), users.map((actor) => actor.role), users.map((actor) => actor.name)],
    );
    if (riders.length)
      await client.query(
        `INSERT INTO riders (user_id, capacity)
         SELECT * FROM unnest($1::uuid[], $2::integer[]) AS input(user_id, capacity)`,
        [riders.map((rider) => rider.id), riders.map(() => input.rider_capacity)],
      );
    if (restaurants.length)
      await client.query(
        `INSERT INTO restaurants (user_id, name, lat, lng)
         SELECT * FROM unnest($1::uuid[], $2::text[], $3::double precision[], $4::double precision[])
         AS input(user_id, name, lat, lng)`,
        [
          restaurants.map((restaurant) => restaurant.id),
          restaurants.map((restaurant) => restaurant.name),
          restaurants.map((restaurant) => restaurant.point.lat),
          restaurants.map((restaurant) => restaurant.point.lng),
        ],
      );
  });

  if (riders.length) {
    const now = Math.floor(Date.now() / 1000);
    const locations = riders.flatMap((rider) => {
      const point = nearbyPoint(input.near.lat, input.near.lng, 2);
      return [point.lng, point.lat, rider.id];
    });
    const lastSeen = riders.flatMap((rider) => [now, rider.id]);
    const pipeline = redis.pipeline();
    pipeline.geoadd('riders:geo', ...locations);
    pipeline.zadd('riders:lastseen', ...lastSeen);
    await pipeline.exec();
  }

  return {
    riders: riders.map((rider) => ({ id: rider.id, token: rider.token, capacity: input.rider_capacity })),
    restaurants: restaurants.map(({ id, token }) => ({ id, token })),
    customers: customers.map(({ id, token }) => ({ id, token })),
  };
}
