#!/usr/bin/env node
import {
  createConsumerRunner,
  createEventDispatcher,
  createLogger,
  pgAdapter,
} from "@obh/events"
import { Pool } from "pg"
import { loadConfig } from "./config"
import { demoConsumers } from "./consumers"
import { startHealthServer } from "./health"

async function main(): Promise<void> {
  const cfg = loadConfig()
  const log = createLogger(cfg.logLevel)
  const pool = new Pool({ connectionString: cfg.databaseUrl })
  const db = pgAdapter(pool)
  const consumers = demoConsumers(log)

  log.info("eventd starting", {
    instance_id: cfg.instanceId,
    source: cfg.source,
    poll_interval_ms: cfg.pollIntervalMs,
    batch_size: cfg.batchSize,
    max_attempts: cfg.maxAttempts,
    log_level: cfg.logLevel,
    health_port: cfg.healthPort,
  })
  for (const c of consumers) {
    log.info("consumer registered", { consumer: c.name, events: c.events })
  }

  const dispatcher = createEventDispatcher({
    db,
    consumers,
    batchSize: cfg.batchSize,
    instanceId: cfg.instanceId,
    logger: log,
  })
  const runner = createConsumerRunner({
    db,
    consumers,
    batchSize: cfg.batchSize,
    maxAttempts: cfg.maxAttempts,
    instanceId: cfg.instanceId,
    logger: log,
  })

  const health = cfg.healthPort ? startHealthServer(cfg.healthPort, db) : undefined

  let running = true
  let ticking = false

  const tick = async (): Promise<void> => {
    if (!running || ticking) return
    ticking = true
    try {
      const dispatched = await dispatcher.tick()
      const delivered = await runner.tick()
      if (dispatched || delivered) {
        log.debug("tick complete", { dispatched, delivered })
      }
    } catch (err) {
      log.error("tick failed", {
        error: err instanceof Error ? err.message : String(err),
      })
    } finally {
      ticking = false
    }
  }

  const timer = setInterval(() => void tick(), cfg.pollIntervalMs)

  const shutdown = async (signal: string): Promise<void> => {
    if (!running) return
    running = false
    log.info("eventd stopping", { signal })
    clearInterval(timer)

    // Let an in-flight tick finish (bounded) before closing the pool.
    let waited = 0
    while (ticking && waited < 30_000) {
      await new Promise((r) => setTimeout(r, 100))
      waited += 100
    }

    health?.close()
    await pool.end()
    log.info("eventd stopped")
    process.exit(0)
  }

  process.on("SIGTERM", () => void shutdown("SIGTERM"))
  process.on("SIGINT", () => void shutdown("SIGINT"))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
