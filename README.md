# Tomato Live: order dispatch and live tracking backend

Backend for AccioJob India AI Open, Round 2 (Software Engineer, Backend, Build level).
Customers place orders, restaurants prepare them, the nearest free rider is offered each ready order,
and customers watch the rider move live with an updating ETA.

- Live API: https://tomato-live-backend-kokz-khaki.vercel.app
- API docs (OpenAPI / Swagger): https://tomato-live-backend-kokz-khaki.vercel.app/docs
- Design, data model and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md)
- AI usage log: [docs/AI_USAGE.md](docs/AI_USAGE.md)

## Feature status

| Item | What it covers | Status |
|---|---|---|
| M1 | JWT auth with four roles (customer, restaurant, rider, admin), Zod validation, one error format | Done, live |
| M2 | Order state machine, cancellation rules, idempotent order creation | Done, live |
| M3 | Rider pings stored in Redis GEO, riders silent for 60 s count as offline | Done, live |
| M4 | Nearest-rider dispatch, 30 s offers, no double assignment, capacity respected | Done, live. Correct under load; latency under heavy load on the free tiers is a known limit (see Tests and simulator) |
| M5 | Live tracking over SSE with status, rider location and updating ETA | Done, live |
| M6 | Signed payment webhook, replay protection, order accepted only after payment | Done, live |
| M7 | Support answers from tool calls plus delay-reason classification | Done, live |
| G1 | Integration tests for dispatch races | Done (`pnpm test:integration`) |
| G2 | Simulator with moving riders and many orders | Done (`pnpm simulate`) |
| Bonus | Batching, surge-aware assignment, rate limiting | Not implemented |

## Quick start (local)

Requirements: Node 22, pnpm, a Postgres database, a Redis server (6.2 or newer).

```bash
pnpm install
cp .env.example .env        # then fill in the values
pnpm migrate                # applies the SQL files in migrations/
pnpm dev                    # http://localhost:3000 , docs at /docs
```

Local Redis and Postgres on a Mac: `brew install redis postgresql@16`, then
`brew services start redis`, `brew services start postgresql@16` and `createdb tomato_dev`.

### Environment variables

See `.env.example`. No real values are committed.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (use the pooled one on Neon) |
| `REDIS_URL`, `REDIS_TOKEN` | Redis connection (Upstash in production, local Redis for development) |
| `JWT_SECRET` | Signs the JWTs |
| `ENABLE_EVAL` | `true` turns on `POST /api/eval/actors` |
| `WEBHOOK_SECRET` | HMAC secret for the payment webhook (`whsec_aiopen_r2_test` on the deployment) |
| `LLM_API_KEY` | Optional. Gemini key for the support assistant; without it the template fallback answers |
| `ALLOW_DESTRUCTIVE` | Set to `true` only on a dev machine to run the integration tests |

## API overview

| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/orders` | customer | Create an order. Needs an `Idempotency-Key` header |
| `GET /api/orders/:id` | customer, restaurant, assigned rider, admin | Read an order (`id`, `status`, `total`, ...) |
| `POST /api/orders/:id/status` | restaurant, rider, customer, admin | Move the order through its states |
| `GET /api/orders/:id/track` | same as read | Server-Sent Events stream |
| `POST /api/riders/:id/location` | rider (own id) | Location ping, every 5 s |
| `GET /api/riders/:id/offers` | rider (own id) | Pending offers: `{ "offers": [{ "offer_id", "order_id" }] }` |
| `POST /api/riders/:id/offers/:offerId/accept` | rider (own id) | Accept an offer |
| `POST /api/payments/webhook` | payment provider | Signed `payment.succeeded` events |
| `POST /api/support/ask` | customer, admin | Ask where an order is or why it is late |
| `POST /api/eval/actors` | anyone, only when `ENABLE_EVAL=true` | Create test riders, restaurants and customers with tokens |
| `GET /api/health` | anyone | Health check |

All errors use one shape: `{ "error": { "code", "message", "details" } }`.

Request bodies accept common field-name variations (for example `restaurantId`, `quantity`, `latitude`, `message`), because the brief does not fix them. The canonical names are the ones shown in `/docs`.

### Order states

`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, with `CANCELLED` possible from `PLACED`, `ACCEPTED` and `READY`.
Payment success moves `PLACED` to `ACCEPTED`. Repeating the current status returns 200 and changes nothing.

## Test logins

There are no passwords. Tokens come from the evaluation hook, which is enabled on the deployment:

```bash
curl -s -X POST https://tomato-live-backend-kokz-khaki.vercel.app/api/eval/actors \
  -H "Content-Type: application/json" \
  -d '{"riders":2,"restaurants":1,"customers":1,"near":{"lat":25.6,"lng":85.1},"rider_capacity":2}'
```

The response contains an `id` and a `token` for each actor. Use the token as `Authorization: Bearer <token>`.
Admin token (local): `pnpm admin-token`.

A full walkthrough with curl: create an order as the customer, pay it by sending a signed webhook
(`pnpm sign-webhook '<raw json body>'` prints the `X-Signature` value), have the restaurant set `READY`,
ping a rider location, read `GET /api/riders/:id/offers`, accept the offer, then open the track stream.

## Live tracking (SSE)

`GET /api/orders/:id/track` with `Authorization: Bearer <token>`, or `?token=<token>` for browsers (`EventSource` cannot set headers).

| Event | Data |
|---|---|
| `snapshot` | `status`, `rider_lat`, `rider_lng`, `eta_seconds`, `eta_minutes` (sent first) |
| `status` | `{ "status": "PICKED_UP" }` |
| `location` | `{ "rider_lat", "rider_lng" }` |
| `eta` | `{ "eta_seconds", "eta_minutes" }` |

Heartbeat comments keep the connection open. The stream ends after `DELIVERED` or `CANCELLED`, and after about
270 seconds so the platform does not cut it; clients reconnect and receive a fresh snapshot.

## Payment webhook

`POST /api/payments/webhook` with body `{ "id", "type": "payment.succeeded", "data": { "order_id", "amount" } }` and header
`X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`.

| Case | Result |
|---|---|
| Valid signature, first time | 200 `processed`, order becomes `ACCEPTED` and `PAID` |
| Same event id again | 200 `duplicate`, nothing changes |
| Missing or wrong signature | 401 |
| Timestamp more than 5 minutes off | 400 `STALE_TIMESTAMP` |
| Amount different from the order total | 400 `AMOUNT_MISMATCH` |

## Tests and simulator

```bash
pnpm test               # unit tests; the race suite skips itself unless the safe environment is set
pnpm test:integration   # runs the dispatch race tests (needs local Postgres and Redis)
pnpm simulate https://<host> --riders 100 --orders 300 --seconds 120
pnpm cleanup --yes      # cancels leftover test orders and clears dispatch state in Redis
```

The race tests refuse to run unless `ALLOW_DESTRUCTIVE=true` and Redis is on `localhost`, so they cannot touch production data.
They cover parallel accepts of one offer, capacity limits under parallel accepts, accepting after expiry, accept racing expiry,
parallel dispatch of one order, and cancelling an order that has a pending offer.

The simulator creates riders that ping every 5 s and accept offers, creates orders over time, pays them with signed webhooks,
drives them to `DELIVERED`, and prints `PASS` only if there were no double assignments, no capacity violations and nothing stuck.

Results so far:

| Run | Setup | Result |
|---|---|---|
| Rehearsal | Local, 20 riders, 60 orders, 60 s | PASS. 60 of 60 delivered, median READY to accepted 0.91 s, 95th percentile 1.88 s |
| Full size | Local database and Redis, 100 riders, 300 orders, 120 s | PASS. All 300 accepts returned 200, no order with more than one rider, no rider over capacity, median 0.97 s, 95th percentile 1.94 s |
| Full size | Deployed on Vercel with free Neon and Upstash, same load | Correctness held (0 orders with more than one rider, 0 riders over capacity), but the deployment slowed down under 100 polling riders: 187 of 255 created orders were delivered in the time allowed, the median time from READY to accepted was 57 s and many requests reached the simulator's 30 s timeout |

The last row is the main known weakness. The likely causes and the planned fixes are in the "Observed behaviour under load" section of [ARCHITECTURE.md](ARCHITECTURE.md).

<!-- update the last row after the performance work and the next live run -->

## Deployment

Deployed on Vercel. The project is a single Hono app exported from `src/index.ts`; Vercel detects it with no extra config.
Set the environment variables above in the project settings, run `pnpm migrate` against the production database
(Vercel does not run migrations), then deploy.

## Known limits

- There is no always-on worker (see ARCHITECTURE.md). Background jobs run after responses and on rider traffic.
- ETAs use straight-line distance at a fixed average speed.
- Heavy load on the free tiers (Neon free compute, Upstash free Redis, Vercel Hobby) makes responses slow; correctness is not affected.
- The free Redis plan has a monthly command limit (500K commands). One 100-rider, 300-order run uses about 100K commands.
- `POST /api/eval/actors` creates real rows; keep `ENABLE_EVAL` off anywhere that is not a test deployment.

## AI usage

AI tools were used throughout and are listed in [docs/AI_USAGE.md](docs/AI_USAGE.md).