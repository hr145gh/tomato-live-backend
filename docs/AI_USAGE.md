# AI usage log

Two AI tools were used for this project. This file lists what each one did and what I did myself.

- **Claude (chat)**: planning, design review, debugging help, and writing the prompts I gave to Codex.
- **Codex (VS Code)**: wrote most of the code, one module at a time, from those prompts.

## Rules I followed

- One module per prompt, with the rules in `AGENTS.md` loaded into every Codex session.
- I read each diff, ran `pnpm lint`, `pnpm build` and the tests, and tested the behaviour with curl before committing.
- I tested on the live Vercel deployment as well as locally.
- I did not accept code I could not explain. The dispatch accept transaction, the webhook check and the queue were read line by line.

## Log

| Date | Tool | What it did | What I did or checked |
|---|---|---|---|
| 21 Dec | Claude | Read the brief with me, proposed the architecture, the Vercel-compatible design and the day-by-day plan | Chose Node, TypeScript and Hono, and decided the points where the brief is silent |
| 21 Dec | Codex | Project scaffold, config and error format, migration runner and schema, JWT auth and roles, the eval hook | Fixed build errors by hand (wrong imports, a package name typo), set up Neon, Upstash and Vercel, deployed, tested on the live URL |
| 22 Dec | Claude | Reviewed the order code, helped debug Vercel routing | Fixed deployment settings and removed the conflicting `api/` folder |
| 22 Dec | Codex | Orders API, state machine, idempotency, payment webhook and signing script | Tested idempotency, illegal transitions, roles, forged, replayed, stale and wrong-amount webhooks, locally and live |
| 23 Dec | Codex | Rider location ingest and nearest-rider query, offers list | Tested ownership and validation, ran the unit test against Redis |
| 24 Dec | Claude | Reviewed the dispatch and accept code, found the nearest-20 starvation problem | Applied the fixes, ran smoke tests for the happy path, timeout and late accept locally and live |
| 24 Dec | Codex | Dispatch queue, offers, transactional accept, safety checks | Diagnosed leftover test orders blocking riders, cleaned the data |
| 25 Dec | Codex | SSE tracking and ETA, support assistant, delay classifier | Ran the tracking and support scripts, found the model never called a tool, applied the fix |
| 25 Dec | Claude | Reviewed the support grounding, helped decide the queue approach and Redis limits | Checked Upstash usage, created separate dev databases |
| 26 Dec | Codex | Race tests, simulator, cleanup script, faster eval hook | Rewrote test fixtures for readability, proved the capacity test fails when the rule is broken, ran the simulator |
| 26 Dec | Claude | Diagnosed test timeouts and fixture problems, drafted README and ARCHITECTURE.md | Reviewed and corrected the docs against the code |
| 26 Dec | Codex | Input-variation handling for the order, location, webhook and support bodies, root redirect to /docs | Wrote the prompt after listing which parts of the brief leave request shapes open; ran lint, build and all tests |
| 26 Dec | Claude | Read the full-size live simulator result and worked out where the slowdown most likely comes from | Ran the live load test, read the numbers, checked Upstash and Neon usage, decided what to fix first |
| 26 Dec | Codex | Slow request logging, connection timeouts, pool settings, a direct order read and a throttle on rider-triggered queue drains | Pasted the prompt into Codex, ran lint, build, tests, smoke test and local simulations, then pushed |
| 26 Dec | Claude | Slowdown diagnosis and performance diff review | Ran the commands and live tests, shared the results and cleaned up production |

## What AI did not do

- It did not deploy, create accounts or hold any secret. Keys live only in my environment files and Vercel settings.
- It did not decide the design trade-offs in `ARCHITECTURE.md`; I chose them after comparing the options.
