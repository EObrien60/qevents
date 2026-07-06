import { Pool } from "pg"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { pgAdapter } from "../adapters/pg"
import { createConsumerRunner } from "../consumers"
import { createEventClient } from "../emitter"
import { createEventDispatcher } from "../dispatcher"
import { runMigrations } from "../migrations"
import type { EventConsumer } from "../types"

// Integration tests: require a real Postgres. Skipped automatically when
// DATABASE_URL is not set, so `pnpm test` stays green on a laptop with no DB.
const url = process.env.DATABASE_URL
const suite = url ? describe : describe.skip

suite("integration: emit -> dispatch -> deliver", () => {
  const pool = new Pool({ connectionString: url })
  const db = pgAdapter(pool)

  beforeAll(async () => {
    await runMigrations(db)
  })

  beforeEach(async () => {
    await db.query("truncate platform.event_deliveries, platform.events")
  })

  afterAll(async () => {
    await pool.end()
  })

  it("dispatches events into per-consumer deliveries", async () => {
    const client = createEventClient({ source: "test" })
    const consumers: EventConsumer[] = [
      { name: "debug", events: ["*"], handler: () => {} },
      { name: "audit", events: ["consignment.*"], handler: () => {} },
      { name: "metrics", events: ["vehicle.*"], handler: () => {} },
    ]
    const env = await db.transaction((tx) =>
      client.emit(tx, {
        name: "consignment.delivered",
        workspaceId: "ws_int",
        payload: { consignmentId: "c1" },
      }),
    )

    const dispatcher = createEventDispatcher({ db, consumers, instanceId: "d1" })
    expect(await dispatcher.tick()).toBe(1)

    const rows = await db.query<{ consumer: string }>(
      "select consumer from platform.event_deliveries where event_id=$1 order by consumer",
      [env.id],
    )
    // debug (*) and audit (consignment.*) match; metrics (vehicle.*) does not
    expect(rows.rows.map((r) => r.consumer)).toEqual(["audit", "debug"])

    const evStatus = await db.query<{ status: string }>(
      "select status from platform.events where id=$1",
      [env.id],
    )
    expect(evStatus.rows[0]?.status).toBe("dispatched")

    // dispatching again is a no-op (already dispatched)
    expect(await dispatcher.tick()).toBe(0)
  })

  it("delivers to a consumer, retries on failure, then dead-letters", async () => {
    const client = createEventClient({ source: "test" })
    const received: string[] = []
    const consumers: EventConsumer[] = [
      {
        name: "debug",
        events: ["*"],
        handler: (e) => {
          received.push(e.id)
        },
      },
      {
        name: "always_fails",
        events: ["consignment.*"],
        handler: () => {
          throw new Error("boom")
        },
      },
    ]

    const env = await db.transaction((tx) =>
      client.emit(tx, {
        name: "consignment.delivered",
        workspaceId: "ws_int",
        payload: { consignmentId: "c1" },
      }),
    )

    await createEventDispatcher({ db, consumers, instanceId: "d1" }).tick()

    const runner = createConsumerRunner({
      db,
      consumers,
      instanceId: "w1",
      maxAttempts: 2,
      backoff: { initialMs: 1, maxMs: 5, factor: 2, jitter: false },
    })

    // Attempt 1: debug delivered, always_fails fails -> pending
    await runner.tick()
    expect(received).toContain(env.id)

    const okRow = await db.query<{ status: string }>(
      "select status from platform.event_deliveries where event_id=$1 and consumer='debug'",
      [env.id],
    )
    expect(okRow.rows[0]?.status).toBe("delivered")

    // Wait out the tiny backoff, then attempt 2 -> dead (maxAttempts=2)
    await new Promise((r) => setTimeout(r, 25))
    await runner.tick()

    const failRow = await db.query<{ status: string; attempt_count: number }>(
      "select status, attempt_count from platform.event_deliveries where event_id=$1 and consumer='always_fails'",
      [env.id],
    )
    expect(failRow.rows[0]?.status).toBe("dead")
    expect(failRow.rows[0]?.attempt_count).toBe(2)

    // Dead deliveries are not retried
    await new Promise((r) => setTimeout(r, 25))
    await runner.tick()
    const stillDead = await db.query<{ attempt_count: number }>(
      "select attempt_count from platform.event_deliveries where event_id=$1 and consumer='always_fails'",
      [env.id],
    )
    expect(stillDead.rows[0]?.attempt_count).toBe(2)
  })

  it("does not deliver the same delivery twice across concurrent workers", async () => {
    const client = createEventClient({ source: "test" })
    let handled = 0
    const consumers: EventConsumer[] = [
      {
        name: "counter",
        events: ["*"],
        handler: async () => {
          handled++
          await new Promise((r) => setTimeout(r, 20))
        },
      },
    ]

    // Emit 25 events, dispatch them all
    for (let i = 0; i < 25; i++) {
      await db.transaction((tx) =>
        client.emit(tx, {
          name: "vehicle.created",
          workspaceId: "ws_int",
          payload: { vehicleId: `v${i}` },
        }),
      )
    }
    await createEventDispatcher({ db, consumers, instanceId: "d1", batchSize: 100 }).tick()

    // Two runners racing on the same deliveries
    const a = createConsumerRunner({ db, consumers, instanceId: "wA", batchSize: 100 })
    const b = createConsumerRunner({ db, consumers, instanceId: "wB", batchSize: 100 })
    await Promise.all([a.tick(), b.tick()])

    expect(handled).toBe(25)
    const delivered = await db.query<{ n: string }>(
      "select count(*)::text as n from platform.event_deliveries where consumer='counter' and status='delivered'",
    )
    expect(delivered.rows[0]?.n).toBe("25")
  })
})
