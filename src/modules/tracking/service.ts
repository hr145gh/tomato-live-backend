import { streamSSE } from 'hono/streaming';
import { calculateEta, type Coordinates } from '../../lib/eta.js';
import { AppError } from '../../lib/errors.js';
import { redis } from '../../lib/redis.js';
import { verifyToken, type Role } from '../auth/service.js';
import { getOrderStatus, getTrackingOrder } from './repository.js';

type Actor = { id: string; role: Role };
type TrackState = { status?: string; rider_lat?: string; rider_lng?: string };

function canTrack(actor: Actor, order: Awaited<ReturnType<typeof getTrackingOrder>>): boolean {
  return actor.role === 'admin' ||
    (actor.role === 'customer' && order.customer_id === actor.id) ||
    (actor.role === 'restaurant' && order.restaurant_id === actor.id) ||
    (actor.role === 'rider' && order.rider_id === actor.id);
}

function location(state: TrackState): Coordinates | null {
  const lat = Number(state.rider_lat);
  const lng = Number(state.rider_lng);
  return state.rider_lat !== undefined && state.rider_lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat, lng }
    : null;
}

function etaData(state: TrackState, restaurant: Coordinates, dropoff: Coordinates) {
  return calculateEta(restaurant, dropoff, location(state), ['PICKED_UP', 'DELIVERED'].includes(state.status ?? ''));
}

export async function trackOrder(context: Parameters<typeof streamSSE>[0], id: string, token: string | undefined) {
  if (!token) throw new AppError('UNAUTHORIZED', 'Bearer token required', 401);
  const actor = await verifyToken(token);
  const order = await getTrackingOrder(id);
  if (!canTrack({ id: actor.sub, role: actor.role }, order))
    throw new AppError('FORBIDDEN', 'You cannot access this order', 403);

  const restaurant = { lat: order.restaurant_lat, lng: order.restaurant_lng };
  const dropoff = { lat: order.dropoff_lat, lng: order.dropoff_lng };
  const initial = await redis.hgetall(`order:${id}:track`);
  const current: TrackState = { ...initial, status: order.status };
  const initialLocation = location(current);

  return streamSSE(context, async (stream) => {
    await stream.writeSSE({ event: 'snapshot', data: JSON.stringify({
      status: current.status,
      rider_lat: initialLocation?.lat ?? null,
      rider_lng: initialLocation?.lng ?? null,
      ...etaData(current, restaurant, dropoff),
    }) });
  let lastStatus = order.status;
    let lastLat = current.rider_lat;
    let lastLng = current.rider_lng;
  let lastEta = JSON.stringify(etaData({ ...current, status: order.status }, restaurant, dropoff));
    const startedAt = Date.now();
    let tick = 0;
    while (!stream.aborted && Date.now() - startedAt < 270_000) {
      await stream.sleep(1000);
      if (stream.aborted) break;
      tick += 1;
      const state = await redis.hgetall(`order:${id}:track`);
      if (tick % 5 === 0) {
        const dbStatus = await getOrderStatus(id);
        if (dbStatus === null) break;
        if (dbStatus !== state.status) state.status = dbStatus;
      }
      const status = state.status || lastStatus;
      if (status !== lastStatus) {
        await stream.writeSSE({ event: 'status', data: JSON.stringify({ status }) });
        lastStatus = status;
      }
      if (state.rider_lat !== lastLat || state.rider_lng !== lastLng) {
        const point = location(state);
        await stream.writeSSE({ event: 'location', data: JSON.stringify({ rider_lat: point?.lat ?? null, rider_lng: point?.lng ?? null }) });
        lastLat = state.rider_lat;
        lastLng = state.rider_lng;
      }
      state.status = status;
      const eta = etaData(state, restaurant, dropoff);
      const etaKey = JSON.stringify(eta);
      if (etaKey !== lastEta) {
        await stream.writeSSE({ event: 'eta', data: etaKey });
        lastEta = etaKey;
      }
      if (['DELIVERED', 'CANCELLED'].includes(status)) break;
      if (tick % 15 === 0) await stream.write(': ping\n\n');
    }
  });
}
