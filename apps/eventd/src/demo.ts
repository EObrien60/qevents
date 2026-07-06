import {
  createEventClient,
  createEventRegistry,
  createLogger,
  pgAdapter,
  runMigrations,
} from "@obh/events"
import { Pool } from "pg"
import { loadConfig } from "./config"
import { allEvents } from "./events"

/**
 * Emit one qHaul-style event, end to end. Run this, then run `obh-eventd`
 * (or `pnpm --filter @obh/eventd start`) with the debug consumer to watch it
 * get dispatched and delivered.
 */
async function main(): Promise<void> {
  const cfg = loadConfig()
  const log = createLogger(cfg.logLevel)
  const pool = new Pool({ connectionString: cfg.databaseUrl })
  const db = pgAdapter(pool)

  await runMigrations(db)

  const registry = createEventRegistry(allEvents, { onUnknown: "warn", logger: log })
  const events = createEventClient({ source: "demo", registry })

  const env = await db.transaction((tx) =>
    events.emit(tx, {
      name: "consignment.delivered",
      workspaceId: "ws_demo",
      actorId: "usr_demo",
      payload: {
        consignmentId: "con_demo",
        driverId: "drv_demo",
        deliveredAt: new Date().toISOString(),
        podFileIds: [],
      },
    }),
  )

  log.info("emitted demo event", { event_id: env.id, event_name: env.name })
  await pool.end()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
