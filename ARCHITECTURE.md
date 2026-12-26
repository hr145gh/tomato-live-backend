# Architecture

Tomato Live is one Hono application deployed on Vercel, with Postgres as the source of truth
and Redis for locations, tracking state and the job queue.

## System diagram

```mermaid
flowchart LR
  customer([Customer]) -->|orders, track stream, support| api[Hono API on Vercel]
  restaurant([Restaurant]) -->|status changes| api
  rider([Rider]) -->|location pings, offers, accept| api
  provider([Payment provider]) -->|signed webhook| api
  api --> pg[(Postgres: orders, offers, riders, events)]
  api --> redis[(Redis: rider GEO, last seen, job queue, tracking state)]
  api -->|tool calls| llm[Gemini API]
```

## Dispatch flow

```mermaid
sequenceDiagram
  participant R as Restaurant
  participant A as API
  participant Q as Redis job queue
  participant D as Postgres
  participant P as Rider
  R->>A: POST status READY
  A->>D: conditional UPDATE of the order, plus an event row
  A->>Q: add a dispatch job
  A-->>R: 200 sent
  Note over A,Q: after the response, due jobs are drained
  A->>D: choose nearest eligible rider, insert a 30 s offer
  A->>Q: add an expiry job for 31 s later
  P->>A: GET offers
  A-->>P: the offer
  P->>A: POST accept
  A->>D: three conditional updates in one transaction
  A-->>P: 200 with the order
```

If the rider does not accept, the expiry job marks the offer expired and queues a new dispatch, which skips riders
who already had an offer for that order.

## Data model

Postgres tables (see `migrations/001_initial_schema.sql`):

| Table | Purpose | Notes |
|---|---|---|
| `users` | Every actor | `role` is one of customer, restaurant, rider, admin |
| `riders` | Rider capacity | `capacity`, `active_orders` (orders currently carried) |
| `restaurants` | Restaurant location | `lat`, `lng` |
| `orders` | The order | `status`, `payment_status`, `total`, `rider_id`, dropoff, `idempotency_key`, `request_hash`, `delay_reason`. Unique on (`customer_id`, `idempotency_key`) |
| `order_events` | Append-only history | One row per creation, payment, status change, offer created, expired, accepted. Feeds the support answers and the delay classifier |
| `offers` | Offer of one order to one rider | `status` PENDING, ACCEPTED, EXPIRED or CANCELLED, `expires_at` |
| `payments` | Recorded payments | One per successful event |
| `processed_webhooks` | Seen webhook event ids | Primary key on the event id gives idempotency |

Key constraint: a partial unique index `one_live_offer_per_order` on `offers(order_id)` where status is PENDING or ACCEPTED.
It makes it impossible for the database to hold two live offers for one order.

Redis keys:

| Key | Purpose |
|---|---|
| `riders:geo` | GEO set of rider positions |
| `riders:lastseen` | Sorted set, score is the last ping time |
| `jobs:due` | Sorted set job queue, score is the due time |
| `dispatch:attempts` | Retry counter per order |
| `rider:<id>:orders` | Orders a rider carries, used to fan out location updates |
| `order:<id>:track` | Latest status, rider position and ETA, read by the SSE stream |

## How the guarantees are met

**No order goes to two riders, and no rider exceeds capacity.** Accepting an offer is one transaction with three
conditional updates, and each one rolls everything back if it matches no row:

1. Mark the offer ACCEPTED only if it is still PENDING and not past `expires_at`.
2. Add one to the rider's `active_orders` only if it is below `capacity`. The row lock makes parallel accepts take turns.
3. Set the order's rider only if the order is still READY and has no rider.

The database decides every race. The unique index backs this up at the dispatch side.

**Accepting after the timeout.** The first update checks `expires_at > now()` using the database clock, so a late accept
matches no row, the transaction rolls back, and the rider gets 409 `OFFER_EXPIRED`. Nothing changes. If the expiry job and
an accept collide at the deadline, exactly one of the two updates wins.

**Location writes at scale.** A ping is one Redis pipeline (GEOADD and ZADD) and never touches Postgres. A thousand riders pinging
every 5 seconds is roughly 200 writes per second. Offline detection needs no sweeper: when choosing riders, those whose last
ping is older than 60 seconds are filtered out.

**Idempotent order creation.** The unique constraint on (customer, idempotency key) decides. A repeat with the same body
returns the original order, a repeat with a different body returns 422, and parallel duplicates still create one order.

**Payments.** The signature is checked against the raw body with a constant-time comparison, timestamps more than
5 minutes off are rejected, and the event id is recorded in the same transaction that updates the order.

**Support answers.** The model can only call three tools (status, timeline, ETA), each of which checks that the caller may see
that order and refuses any other order id. An answer is discarded in favour of a template answer if the model called no tool,
named a status that is not in the tool data, or gave an ETA for a status where none applies. The response says which one answered.
Delay reasons come from a pure function over `order_events` timestamps.

## Trade-offs

| Decision | Why | Cost |
|---|---|---|
| No always-on worker. Jobs live in a Redis sorted set and are processed after responses and from rider pings and polls | Vercel runs short stateless functions, so BullMQ-style workers are not possible | Dispatch latency depends on traffic. When nobody is calling, nothing runs; a safety check every 10 seconds rescues forgotten orders |
| Redis queue instead of Vercel Queues or QStash | Vercel Queues needs a consumer file in `api/`, which collided with our `/api` routes. QStash's free plan allows 1,000 messages a day | Less isolation than a real queue |
| SSE instead of WebSocket | Vercel does not support WebSockets | Streams end after about 270 s and the client reconnects |
| Postgres decides races | Conditional updates are simple, testable and correct under any number of instances | More round trips than an in-memory lock, which would not work across instances anyway |
| Straight-line ETA at 20 km/h | No routing service available | Roads and traffic are ignored |
| Rider positions only in Redis | Keeps pings cheap | Positions are lost if Redis is wiped |
| Eval hook behind an environment flag | The graders need test actors | Must stay off outside test deployments |
| Token in the query string for SSE | Browsers cannot set headers on `EventSource` | Tokens can appear in logs; accepted only on the track route |

## Observed behaviour under load

Local runs with 100 riders and 300 orders pass cleanly. The same load against the deployed free-tier stack is slow: in one run 187 of the
255 orders created were delivered in the allowed time, the median time from READY to accepted was 57 s, and 559 requests timed out at 30 s.
The safety properties held: no order had two riders and no rider exceeded capacity. The system failed slowly, not wrongly.

Likely causes, not yet confirmed with logs:

- Every rider ping and offers poll also starts a drain of the job queue, so about 70 requests a second each start background work that competes
  for the same few database connections (each instance keeps a pool of 5).
- Single reads run inside transactions, which costs extra round trips on a database that is not on the same machine.
- Neon's free compute is small, and each order needs around 50 queries across its life.
- Redis traffic is about 300 commands a second during the run, which the free plan allows but which adds latency.

Planned fixes, in order of value and safety: log slow requests and pool waits so the cause is measured, not guessed; read without transactions;
limit each instance to one drain per half second; cap pool waits so overload shows up as fast errors instead of long hangs; then, if needed, serve
the rider offers list from Redis and merge the two transactions in dispatch.

## What I would do next

- Replace the Redis queue with a real queue and a worker once the host allows it.
- Use road-network routing for ETAs and weight offers by rider rating and current load.
- Add rate limiting, batching of two nearby orders onto one rider, and surge-aware assignment.
- Move rider locations to a time-series store for history.