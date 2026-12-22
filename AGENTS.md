# Tomato Live backend: instructions for coding agents

Project: Tomato Live, order dispatch and live tracking backend, for AccioJob
India AI Open Round 2 (Software Engineer, Backend, Build). Solo project,
public repo, deployed on Vercel. Only what works on the live URL is scored.

Read docs/PLAN.md and docs/VERCEL.md before any task. If they disagree,
VERCEL.md wins. If either disagrees with the brief contract below, the brief
wins.

## Brief contract (names, paths and shapes must not change)

Routes:
- POST /api/orders (Idempotency-Key header)
- POST /api/orders/:id/status
- POST /api/riders/:id/location
- POST /api/riders/:id/offers/:offerId/accept
- GET /api/orders/:id
- GET /api/orders/:id/track (SSE)
- GET /api/riders/:id/offers returns { offers: [{ offer_id, order_id }] }
- POST /api/payments/webhook
- POST /api/support/ask
- POST /api/eval/actors
- OpenAPI docs at /docs

Test hook POST /api/eval/actors:
- body { riders: n, restaurants: n, customers: n, near: { lat, lng },
  rider_capacity: 2 }
- returns { riders: [{ id, token, capacity }], restaurants: [{ id, token }],
  customers: [{ id, token }] }
- only enabled when the env flag ENABLE_EVAL is true

Payment webhook:
- body { id, type: 'payment.succeeded', data: { order_id, amount } }
- header X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret,
  '<t>.<raw body>')>
- secret is the env var WEBHOOK_SECRET, set to whsec_aiopen_r2_test
- verify the signature, process each event once, reject forged and replayed
  events, and only accept the order after payment succeeded

Rules from the brief:
- Roles: customer, restaurant, rider, admin (JWT). Input validation. One
  consistent error format.
- Order JSON includes id, status and total.
- Order states: PLACED, ACCEPTED, READY, PICKED_UP, DELIVERED, with
  cancellation rules. Only legal transitions. Idempotent order creation.
- Riders ping every 5 seconds. A rider silent for 60 seconds is offline.
- When an order is READY, offer it to the nearest available rider within a
  radius. Accept within 30 seconds or it moves to the next rider.
- Never two riders for one order. Never more orders than a rider's capacity.
- Customers get rider location, status and an updating ETA in real time.
- Support answers come from real order data through tool calls and never
  invent a status. Delay reasons are classified for ops.
- Dispatch runs from a Redis-backed job queue (a sorted set scored by due time) processed with waitUntil after the response and lazily from rider pings.

## Stack

Node 22, TypeScript strict, Hono with @hono/zod-openapi, Zod, Postgres (pg,
pooled), Upstash Redis, a Redis-backed job queue (a sorted set scored by due time) processed with waitUntil after the response and lazily from rider pings, Vitest, pnpm.

## Architecture rules

- Modules live in src/modules/<name>/ with routes.ts, service.ts,
  repository.ts, schema.ts. Routes stay thin, rules go in services, SQL only
  in repositories.
- Rider pings go to Redis only, never to Postgres.
- No long-running processes, timers or in-memory state. Every function is
  stateless and short-lived (Vercel).
- Every state change is a conditional UPDATE (WHERE status = ...) and writes
  an order_events row in the same transaction.
- All errors use { error: { code, message, details } } through AppError.
- Legal order transitions live in one file: src/modules/orders/transitions.ts.
- Magic numbers live in src/config.ts.

## Code style

- Plain, readable code a student could explain line by line. Small functions,
  clear names, early returns, functions under about 40 lines.
- Comments explain why, never what. No banner comments, no emoji, no TODOs,
  no dead code, no unused imports.
- No clever abstractions: no base classes, no DI containers, no generics used
  only once.
- Avoid any. Derive types from Zod schemas.
- Follow the existing layout and naming. Do not rename or reformat files you
  were not asked to touch.

## Working rules

- Do only the task asked. Do not add features, endpoints or packages that the
  task or the brief does not call for.
- Before finishing, run pnpm lint and pnpm build, and pnpm test once tests
  exist, and fix any failure.
- Do not run git commit or git push. The owner commits.
- Never create, print or commit secrets. .env.example holds placeholders only.
- Ask before adding a dependency.
- When done, list the files you changed, how to verify the change, and
  anything you were unsure about.
  
