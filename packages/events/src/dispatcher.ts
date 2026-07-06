import { consumerMatches } from "./consumers"
import type { TransactionalEventDb } from "./db"
import { newId } from "./ids"
import { createLogger, type Logger } from "./logger"

/** The dispatcher only needs the routing table, not the handlers. */
export type DispatcherConsumer = { name: string; events: string[] }

export type DispatcherOptions = {
  db: TransactionalEventDb
  consumers: DispatcherConsumer[]
  instanceId: string
  batchSize?: number
  logger?: Logger
}

export type EventDispatcher = {
  /** Claim a batch of pending events and fan them out to deliveries. */
  tick(): Promise<number>
}

type PendingEventRow = { id: string; name: string }

/**
 * Phase 1 of dispatch: scan platform.events for pending rows, create one
 * platform.event_deliveries row per interested consumer, then mark the event
 * dispatched. The whole batch runs in a single transaction using
 * `for update skip locked`, so multiple dispatchers can run side by side and
 * never double-dispatch the same event.
 */
export function createEventDispatcher(opts: DispatcherOptions): EventDispatcher {
  const log = opts.logger ?? createLogger("info")
  const batchSize = opts.batchSize ?? 100

  return {
    tick() {
      return opts.db.transaction(async (tx) => {
        const pending = await tx.query<PendingEventRow>(
          `
          select id, name
          from platform.events
          where status = 'pending' and next_attempt_at <= now()
          order by created_at asc
          limit $1
          for update skip locked
          `,
          [batchSize],
        )

        if (pending.rows.length === 0) return 0

        for (const event of pending.rows) {
          const interested = opts.consumers.filter((c) => consumerMatches(c, event.name))
          for (const consumer of interested) {
            // on conflict do nothing keeps dispatch idempotent per (event, consumer)
            await tx.query(
              `
              insert into platform.event_deliveries
                (id, event_id, consumer, status, attempt_count,
                 next_attempt_at, created_at, updated_at)
              values ($1, $2, $3, 'pending', 0, now(), now(), now())
              on conflict (event_id, consumer) do nothing
              `,
              [newId("del"), event.id, consumer.name],
            )
          }
          await tx.query(
            `update platform.events
             set status = 'dispatched', dispatched_at = now()
             where id = $1`,
            [event.id],
          )
        }

        log.debug("events dispatched", { count: pending.rows.length })
        return pending.rows.length
      })
    },
  }
}
