# qevents

A small, boring, reliable **Postgres-backed event outbox + dispatcher** for OBH
SaaS products (qHaul, qMechanic, …).

Product code should do this:

```txt
write DB
emit event
return response
```

Everything else — audit, notifications, metrics, search, webhooks — happens
later, asynchronously, in a separate worker. The apps only ever say one thing:

```txt
this happened
```

stored reliably, then delivered safely.

This is **not** Kafka, NATS, Temporal, BullMQ, or a workflow engine. It is a
Postgres table, a TypeScript contract, and a poller. On purpose. See
[Non-goals](#non-goals).

---

## How it works

Each SaaS owns its own Postgres database. qevents adds two tables under a
`platform` schema and a worker (`obh-eventd`) that runs alongside that app.
There is **no** global OBH event bus — same code, separate deployments,
separate databases, separate blast radius.

```txt
qHaul stack                 qMechanic stack
  qhaul-api                   qm-api
  qhaul-web                   qm-web
  qhaul-eventd  <-- worker    qm-eventd   <-- worker
  qhaul-postgres              qm-postgres
```

Two phases, both driven by the worker polling Postgres:

1. **Dispatch** — scan `platform.events` for `pending` rows, and for each,
   create one `platform.event_deliveries` row per interested consumer, then mark
   the event `dispatched`.
2. **Deliver** — each consumer processes its own pending deliveries, retrying
   with backoff and dead-lettering after max attempts.

Both phases use `select ... for update skip locked`, so you can run **multiple
workers** safely.

```txt
 emit() ── platform.events (pending)
              │  dispatch
              ▼
           platform.event_deliveries (pending, one per consumer)
              │  deliver (per consumer, at-least-once)
              ▼
           consumer.handler(event)
```

Delivery is **at-least-once**: handlers must be idempotent. Read
[docs/DELIVERY_SEMANTICS.md](docs/DELIVERY_SEMANTICS.md) — it matters.

---

## Repo layout

```txt
packages/events/     @obh/events  — the SDK (define, emit, dispatch, deliver)
apps/eventd/         @obh/eventd  — the worker binary (obh-eventd) + demo
docs/                delivery semantics, notes
```

---

## Install

This is a pnpm workspace targeting Node 20+.

```bash
pnpm install
pnpm -r build
```

Consumers of the SDK also need `zod` (a peer dependency) and a Postgres client
such as `pg`.

---

## Quickstart (demo)

```bash
# 1. Point at a Postgres you can write to
cp .env.example .env
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/qevents_dev

# 2. Create the platform.* tables
pnpm --filter @obh/eventd migrate

# 3. Emit one qHaul-style event (consignment.delivered)
pnpm --filter @obh/eventd demo

# 4. Run the worker — the debug consumer prints the event as it's delivered
pnpm --filter @obh/eventd start
```

You should see the event dispatched, then the `debug` consumer log its payload.

---

## Using the SDK

### 1. Define events (schemas, not classes)

```ts
import { z } from "zod"
import { defineEvent } from "@obh/events"

export const ConsignmentDelivered = defineEvent({
  name: "consignment.delivered",
  version: 1,
  schema: z.object({
    consignmentId: z.string(),
    driverId: z.string().nullable(),
    deliveredAt: z.string(),
    podFileIds: z.array(z.string()).default([]),
  }),
})
```

Events are **facts, not commands**. Name them in the past tense
(`consignment.delivered`), never as instructions (`send_customer_email`).

### 2. Register known events (optional but recommended)

```ts
import { createEventRegistry } from "@obh/events"

const registry = createEventRegistry(
  [ConsignmentDelivered, VehicleCreated, InspectionCompleted],
  { onUnknown: "reject" }, // default: reject in production, warn elsewhere
)
```

A registry validates payloads on emit and resolves the version when you omit it.

### 3. Emit inside your existing transaction

This is the important bit. The domain write and the event insert **commit
together**. If the transaction rolls back, the event never existed.

```ts
import { createEventClient, pgAdapter } from "@obh/events"
import { Pool } from "pg"

const db = pgAdapter(new Pool({ connectionString: process.env.DATABASE_URL }))
const events = createEventClient({ source: "qhaul", registry })

await db.transaction(async (tx) => {
  await tx.query("insert into consignments ...")

  await events.emit(tx, {
    name: "consignment.delivered",
    workspaceId,
    actorId,
    payload: { consignmentId, driverId, deliveredAt, podFileIds },
  })
})
```

`emit` does exactly one thing: **insert an event row**. No HTTP, no email, no
subscriber calls, no enqueue outside the transaction.

A convenience overload exists, but the explicit object form is canonical:

```ts
await events.emit(tx, "consignment.delivered", {
  workspaceId,
  payload: { consignmentId },
})
```

Already have your own Postgres pool/ORM? Implement the tiny `EventDb` interface
(`query(sql, params)`) — you don't have to use the `pg` adapter.

### 4. Register consumers in the worker

```ts
const consumers = [
  {
    name: "debug",
    events: ["*"],
    handler: async (event) => console.log(event.name, event.payload),
  },
  {
    name: "audit",
    events: ["inspection.*", "vehicle.*", "consignment.*"],
    handler: async (event) => {
      /* append immutable audit record — must be idempotent */
    },
  },
]
```

Pattern matching is deliberately simple: `*`, `inspection.*`, or an exact
`inspection.completed`. Nothing else.

---

## The worker: `obh-eventd`

```bash
obh-eventd            # once @obh/eventd is built and on PATH
# or during development:
pnpm --filter @obh/eventd start
```

It starts cleanly, logs its config, polls continuously, and shuts down
gracefully on SIGTERM/SIGINT (stops claiming new work, lets in-flight handlers
finish, then closes the pool).

### Configuration (environment variables)

| Variable                  | Default        | Meaning                                        |
| ------------------------- | -------------- | ---------------------------------------------- |
| `DATABASE_URL`            | *(required)*   | Postgres connection string                     |
| `EVENTD_INSTANCE_ID`      | `eventd-<pid>` | Worker id, recorded in `locked_by`             |
| `EVENTD_POLL_INTERVAL_MS` | `1000`         | Poll loop interval                             |
| `EVENTD_BATCH_SIZE`       | `100`          | Rows claimed per tick, per phase               |
| `EVENTD_MAX_ATTEMPTS`     | `10`           | Delivery attempts before dead-lettering        |
| `EVENTD_LOG_LEVEL`        | `info`         | `debug` \| `info` \| `warn` \| `error`         |
| `EVENTD_SOURCE`           | `eventd`       | Logical product name recorded on events        |
| `EVENTD_HEALTH_PORT`      | *(off)*        | If set, serves `GET /healthz` and `GET /readyz` |

Retry defaults: exponential backoff with jitter, 5s initial, 15m max, dead-letter
after 10 attempts.

---

## Database schema

Two tables under the `platform` schema — full SQL in
[`packages/events/src/migrations/0001_init.sql`](packages/events/src/migrations/0001_init.sql),
also exported programmatically as `INIT_SQL` / `runMigrations(db)`.

- **`platform.events`** — the outbox. One row per emitted fact.
  Statuses: `pending → dispatched` (`processing`, `failed`, `dead` reserved).
- **`platform.event_deliveries`** — one row per (event, consumer).
  Statuses: `pending → processing → delivered`, or `dead` after max attempts
  (`failed`, `skipped` reserved). `unique (event_id, consumer)` makes dispatch
  idempotent.

Migrations are idempotent DDL (`create ... if not exists`), so `runMigrations`
is safe to run on every boot.

---

## Event envelope

```ts
type EventEnvelope<TPayload = unknown> = {
  id: string            // evt_...
  name: string          // consignment.delivered
  version: number
  source: string        // qhaul, qmechanic
  workspaceId: string   // required tenant boundary
  actorId?: string | null
  correlationId?: string | null
  causationId?: string | null
  occurredAt: string    // when the fact happened
  createdAt: string     // when the row was inserted
  payload: TPayload
  metadata?: Record<string, unknown>
}
```

**Keep payloads small** — ids and key snapshot fields, not full entities.
Consumers can query product tables if they need more (mind the coupling).

---

## Testing

```bash
pnpm -r test
```

Unit tests (definitions, registry, matching, backoff, emit) run with no
database. The dispatcher/consumer **integration tests** run against real
Postgres and self-skip unless `DATABASE_URL` is set:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/qevents_test pnpm --filter @obh/events test
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) spins up Postgres 16
and runs the full suite, including the concurrency test that proves two workers
never process the same delivery twice.

---

## Exports

```ts
import {
  defineEvent,
  createEventRegistry,
  createEventClient,
  createEventDispatcher,
  createConsumerRunner,
  pgAdapter,
  runMigrations,
} from "@obh/events"

import type {
  EventEnvelope,
  EventDefinition,
  EventConsumer,
  EventDb,
} from "@obh/events"
```

---

## Non-goals

Deliberately **not** built: a Kafka replacement, distributed streaming, a
workflow builder, event-replay UI, drag-and-drop automation, exactly-once
distributed processing, a cross-product global bus, service mesh, subscription
marketplace, or a frontend dashboard. Audit / notifications / metrics / jobs are
future **consumers**, not part of this library.

If tempted to add a feature, ask:

- Does this help qHaul emit domain facts tomorrow?
- Does this help qMechanic retrofit one endpoint?
- Does this keep product code smaller?

If not, don't build it yet.

## License

MIT
