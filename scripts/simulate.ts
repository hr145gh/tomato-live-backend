import { createHmac, randomUUID } from 'node:crypto';

type Actor = { id: string; token: string };
type Rider = Actor & { capacity: number };
type SimOrder = { id: string; customer: Actor; readyAt: number | null };
type Interval = { start: number; end: number | null };

class RequestFailure extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    public readonly errorType: string,
  ) {
    super(message);
  }
}

function integerArgument(name: string, fallback: number): number {
  const index = process.argv.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
  if (index < 0) return fallback;
  const raw = process.argv[index].includes('=')
    ? process.argv[index].slice(name.length + 1)
    : process.argv[index + 1];
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function addCount(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function percentile(values: number[], fraction: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(fraction * sorted.length) - 1];
}

async function main(): Promise<void> {
  const baseUrl = process.argv[2]?.replace(/\/$/, '');
  if (!baseUrl) throw new Error('Usage: pnpm simulate <BASE_URL> [--riders N] [--orders N] [--seconds N] [--timeout N]');
  const riderCount = integerArgument('--riders', 100);
  const orderCount = integerArgument('--orders', 300);
  const seconds = integerArgument('--seconds', 120);
  const timeoutSeconds = integerArgument('--timeout', 30);
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!webhookSecret) throw new Error('WEBHOOK_SECRET is required');

  const acceptCounts = new Map<string, number>();
  const otherHttpErrors = new Map<string, number>();
  const requestErrorCounts = new Map<string, number>();
  const flowErrorCounts = new Map<string, number>();

  async function fetchRequest(path: string, options: RequestInit = {}): Promise<Response> {
    const method = (options.method ?? 'GET').toUpperCase();
    const url = `${baseUrl}${path}`;
    const urlPath = new URL(url).pathname;
    const start = Date.now();
    try {
      const result = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutSeconds * 1000),
      });
      const elapsed = Date.now() - start;
      if (!result.ok)
        throw new RequestFailure(`${method} ${urlPath} failed with HTTP ${result.status} after ${elapsed}ms`, result.status, 'http');
      return result;
    } catch (error) {
      if (error instanceof RequestFailure) throw error;
      const elapsed = Date.now() - start;
      const errorType = error instanceof Error ? error.name : typeof error;
      throw new RequestFailure(`${method} ${urlPath} failed with ${errorType} after ${elapsed}ms`, null, errorType);
    }
  }

  const actorRequestStartedAt = Date.now();
  const response = await fetchRequest('/api/eval/actors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ riders: riderCount, restaurants: 20, customers: 50, near: { lat: 25.6, lng: 85.1 }, rider_capacity: 2 }),
  });
  const actors = await response.json() as { riders: Rider[]; restaurants: Actor[]; customers: Actor[] };
  console.log(`Actors created in ${((Date.now() - actorRequestStartedAt) / 1000).toFixed(2)} seconds.`);

  const orders: SimOrder[] = [];
  const acceptsByOrder = new Map<string, Set<string>>();
  const intervalsByRider = new Map<string, Interval[]>();
  const attemptedOffers = new Set<string>();
  const startedDeliveries = new Set<string>();
  const firstAcceptOrders = new Set<string>();
  const latencySeconds: number[] = [];
  const deliveredOrders = new Set<string>();
  let stopRiders = false;

  async function request(path: string, options: RequestInit, isAccept = false): Promise<Response | null> {
    try {
      const result = await fetchRequest(path, options);
      if (isAccept) addCount(acceptCounts, String(result.status));
      return result;
    } catch (error) {
      if (error instanceof RequestFailure && error.status !== null) {
        if (isAccept) addCount(acceptCounts, String(error.status));
        else addCount(otherHttpErrors, String(error.status));
      } else {
        addCount(requestErrorCounts, error instanceof RequestFailure ? error.errorType : 'unknown');
      }
      return null;
    }
  }

  async function setOrderStatus(order: SimOrder, rider: Rider, status: 'PICKED_UP' | 'DELIVERED'): Promise<boolean> {
    const result = await request(`/api/orders/${order.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rider.token}` },
      body: JSON.stringify({ status }),
    });
    return result?.status === 200;
  }

  async function deliver(order: SimOrder, rider: Rider): Promise<void> {
    await sleep(randomBetween(2, 5) * 1000);
    if (!(await setOrderStatus(order, rider, 'PICKED_UP'))) return;
    await sleep(randomBetween(5, 15) * 1000);
    if (await setOrderStatus(order, rider, 'DELIVERED')) {
      const interval = intervalsByRider.get(rider.id)?.find((item) => item.end === null && item.start === acceptedAt.get(`${order.id}:${rider.id}`));
      if (interval) interval.end = Date.now();
      deliveredOrders.add(order.id);
    }
  }

  const acceptedAt = new Map<string, number>();

  async function checkOffers(rider: Rider): Promise<void> {
    const result = await request(`/api/riders/${rider.id}/offers`, {
      headers: { Authorization: `Bearer ${rider.token}` },
    });
    if (!result?.ok) return;
    const payload = await result.json() as { offers: Array<{ offer_id: string; order_id: string }> };
    for (const offer of payload.offers) {
      const key = `${rider.id}:${offer.offer_id}`;
      if (attemptedOffers.has(key)) continue;
      attemptedOffers.add(key);
      const accepted = await request(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${rider.token}` },
      }, true);
      if (accepted?.status !== 200) continue;
      const order = orders.find((item) => item.id === offer.order_id);
      const heldKey = `${offer.order_id}:${rider.id}`;
      const acceptingRiders = acceptsByOrder.get(offer.order_id) ?? new Set<string>();
      acceptingRiders.add(rider.id);
      acceptsByOrder.set(offer.order_id, acceptingRiders);
      if (!firstAcceptOrders.has(offer.order_id) && order?.readyAt !== null && order?.readyAt !== undefined) {
        latencySeconds.push((Date.now() - order.readyAt) / 1000);
        firstAcceptOrders.add(offer.order_id);
      }
      if (!startedDeliveries.has(heldKey)) {
        startedDeliveries.add(heldKey);
        const start = Date.now();
        acceptedAt.set(heldKey, start);
        const intervals = intervalsByRider.get(rider.id) ?? [];
        intervals.push({ start, end: null });
        intervalsByRider.set(rider.id, intervals);
        if (order) void deliver(order, rider);
      }
    }
  }

  const acceptedCount = () => [...acceptsByOrder.values()].reduce((total, riders) => total + riders.size, 0);
  console.log('Rider loops started.');
  const progressTimer = setInterval(() => {
    console.log(`Progress: orders_created=${orders.length} delivered=${deliveredOrders.size} accepted=${acceptedCount()}`);
  }, 10_000);

  const riderLoops = actors.riders.map(async (rider) => {
    let lat = 25.6 + (Math.random() - 0.5) * 0.02;
    let lng = 85.1 + (Math.random() - 0.5) * 0.02;
    let nextLocation = 0;
    let nextOffers = 0;
    while (!stopRiders) {
      try {
        const now = Date.now();
        if (now >= nextLocation) {
          lat += (Math.random() - 0.5) * 0.001;
          lng += (Math.random() - 0.5) * 0.001;
          await request(`/api/riders/${rider.id}/location`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rider.token}` },
            body: JSON.stringify({ lat, lng }),
          });
          nextLocation = Date.now() + 5000;
        }
        if (Date.now() >= nextOffers) {
          await checkOffers(rider);
          nextOffers = Date.now() + 2000;
        }
      } catch (error) {
        addCount(flowErrorCounts, error instanceof Error ? error.name : 'unknown');
      }
      await sleep(100);
    }
  });

  const scheduleStart = Date.now();
  const createTasks = actors.customers.length && actors.restaurants.length
    ? Array.from({ length: orderCount }, async (_, index) => {
      const scheduledAt = scheduleStart + Math.floor((index * seconds * 1000) / orderCount);
      await sleep(Math.max(0, scheduledAt - Date.now()));
      try {
        const customer = actors.customers[index % actors.customers.length];
        const restaurant = actors.restaurants[index % actors.restaurants.length];
        const createKey = randomUUID();
        const created = await request('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customer.token}`, 'Idempotency-Key': createKey },
          body: JSON.stringify({
            restaurant_id: restaurant.id,
            items: [{ name: 'Simulation meal', qty: 1, price: 100 }],
            delivery: { lat: 25.6 + (Math.random() - 0.5) * 0.02, lng: 85.1 + (Math.random() - 0.5) * 0.02 },
          }),
        });
        if (created?.status !== 201) {
          if (created) addCount(otherHttpErrors, String(created.status));
          return;
        }
        const orderData = await created.json() as { id: string; total: number };
        const order: SimOrder = { id: orderData.id, customer, readyAt: null };
        orders.push(order);
        acceptsByOrder.set(order.id, new Set());

        const event = { id: randomUUID(), type: 'payment.succeeded', data: { order_id: order.id, amount: orderData.total } };
        const rawBody = JSON.stringify(event);
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signature = createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
        await request('/api/payments/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Signature': `t=${timestamp},v1=${signature}` },
          body: rawBody,
        });
        await sleep(randomBetween(2, 8) * 1000);
        order.readyAt = Date.now();
        await request(`/api/orders/${order.id}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${restaurant.token}` },
          body: JSON.stringify({ status: 'READY' }),
        });
      } catch (error) {
        addCount(flowErrorCounts, error instanceof Error ? error.name : 'unknown');
      }
    })
    : [];
  await Promise.all(createTasks);

  console.log('Final wait started (up to 120 seconds for delivery).');
  const pollDeadline = Date.now() + 120_000;
  while (Date.now() < pollDeadline && deliveredOrders.size < orders.length) {
    const statuses = await Promise.all(orders.map(async (order) => {
      try {
        const result = await request(`/api/orders/${order.id}`, {
          headers: { Authorization: `Bearer ${order.customer.token}` },
        });
        if (!result?.ok) return null;
        return await result.json() as { id: string; status: string };
      } catch (error) {
        addCount(flowErrorCounts, error instanceof Error ? error.name : 'unknown');
        return null;
      }
    }));
    statuses.forEach((status) => {
      if (status?.status === 'DELIVERED') deliveredOrders.add(status.id);
    });
    if (deliveredOrders.size < orders.length) await sleep(2000);
  }
  stopRiders = true;
  clearInterval(progressTimer);
  await Promise.all(riderLoops);

  const riderCapacity = new Map(actors.riders.map((rider) => [rider.id, rider.capacity]));
  const exceededRiders: string[] = [];
  const peakOrdersByRider = new Map(actors.riders.map((rider) => [rider.id, 0]));
  for (const [riderId, intervals] of intervalsByRider) {
    const changes = intervals.flatMap((interval) => [
      { at: interval.start, delta: 1 },
      { at: interval.end ?? Date.now(), delta: -1 },
    ]).sort((left, right) => left.at - right.at || left.delta - right.delta);
    let current = 0;
    let peak = 0;
    for (const change of changes) {
      current += change.delta;
      peak = Math.max(peak, current);
    }
    peakOrdersByRider.set(riderId, peak);
    if (peak > (riderCapacity.get(riderId) ?? 0)) exceededRiders.push(riderId);
  }
  const multiAcceptOrders = [...acceptsByOrder.values()].filter((riders) => riders.size > 1).length;
  const stuck = orders.length - deliveredOrders.size;
  const latencies = latencySeconds.map((value) => Number(value.toFixed(2)));
  const passed = orders.length === orderCount && stuck === 0 && multiAcceptOrders === 0 && exceededRiders.length === 0;

  console.log(JSON.stringify({
    orders_created: orders.length,
    orders_delivered: deliveredOrders.size,
    orders_stuck: stuck,
    orders_with_multiple_accepting_riders: multiAcceptOrders,
    riders_exceeding_capacity: exceededRiders.length,
    accepting_riders_by_order: Object.fromEntries([...acceptsByOrder].map(([orderId, riderSet]) => [orderId, [...riderSet]])),
    rider_peak_concurrent_orders: Object.fromEntries(peakOrdersByRider),
    accept_counts_by_status_code: Object.fromEntries([...acceptCounts].sort(([left], [right]) => Number(left) - Number(right))),
    other_http_error_counts: Object.fromEntries([...otherHttpErrors].sort(([left], [right]) => Number(left) - Number(right))),
    network_errors: [...requestErrorCounts.values()].reduce((sum, count) => sum + count, 0),
    request_error_counts_by_type: Object.fromEntries(requestErrorCounts),
    order_flow_error_counts_by_type: Object.fromEntries(flowErrorCounts),
    ready_to_first_accept_seconds: { median: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
    result: passed ? 'PASS' : 'FAIL',
  }, null, 2));
  if (!passed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Simulation failed');
  process.exitCode = 1;
});
