import { computeBackoffMs, DEFAULT_BACKOFF, type BackoffOptions } from "./backoff"
import type { TransactionalEventDb } from "./db"
import { createLogger, type Logger } from "./logger"
import type { EventConsumer, EventEnvelope } from "./types"

/**
 * Match an event name against a single pattern. Supported forms:
 *   "*"                    matches every event
 *   "inspection.*"         matches inspection.completed, inspection.failed, ...
 *   "inspection.completed" exact match
 * No other expressions. Deliberately boring.
 */
export function matchesPattern(pattern: string, name: string): boolean {
  if (pattern === "*") return true
  if (pattern === name) return true
  if (pattern.endsWith(".*")) {
    const prefix = pattern.slice(0, -2)
    return name === prefix || name.startsWith(`${prefix}.`)
  }
  return false
}

export function consumerMatches(consumer: { events: string[] }, name: string): boolean {
  return consumer.events.some((pattern) => matchesPattern(pattern, name))
}

type EventRow = {
  id: string
  name: string
  version: number
  source: string
  workspace_id: string
  actor_id: string | null
  correlation_id: string | null
  causation_id: string | null
  occurred_at: string | Date
  created_at: string | Date
  payload: unknown
  metadata: unknown
}

const toIso = (v: string | Date): string =>
  v instanceof Date ? v.toISOString() : new Date(v).toISOString()

const rowToEnvelope = (row: EventRow): EventEnvelope => ({
  id: row.id,
  name: row.name,
  version: row.version,
  source: row.source,
  workspaceId: row.workspace_id,
  actorId: row.actor_id,
  correlationId: row.correlation_id,
  causationId: row.causation_id,
  occurredAt: toIso(row.occurred_at),
  createdAt: toIso(row.created_at),
  payload: row.payload,
  metadata: (row.metadata as Record<string, unknown>) ?? {},
})

export type ConsumerRunnerOptions = {
  db: TransactionalEventDb
  consumers: EventConsumer[]
  instanceId: string
  batchSize?: number
  maxAttempts?: number
  backoff?: BackoffOptions
  /** Reclaim deliveries stuck in `processing` for longer than this (default 5m). */
  lockTimeoutMs?: number
  logger?: Logger
}

export type ConsumerRunner = {
  consumers: EventConsumer[]
  /** Process one batch per consumer. Returns total deliveries handled. */
  tick(): Promise<number>
}

const MAX_ERROR_LEN = 4000

const truncateError = (err: unknown): string => {
  const msg = err instanceof Error ? err.stack ?? err.message : String(err)
  return msg.length > MAX_ERROR_LEN ? msg.slice(0, MAX_ERROR_LEN) : msg
}

type ClaimedDelivery = { deliveryId: string; attempt: number; event: EventEnvelope }

/**
 * Runs registered consumers against their pending deliveries.
 *
 * Delivery is at-least-once. Each delivery is claimed in a short transaction
 * (status -> processing, attempt_count++), the handler runs OUTSIDE any
 * transaction, then a second short write records the outcome. A crash between
 * claim and outcome leaves the row in `processing`; it is reclaimed once
 * lockTimeoutMs elapses. Handlers MUST be idempotent.
 */
export function createConsumerRunner(opts: ConsumerRunnerOptions): ConsumerRunner {
  const log = opts.logger ?? createLogger("info")
  const batchSize = opts.batchSize ?? 100
  const maxAttempts = opts.maxAttempts ?? 10
  const backoff = opts.backoff ?? DEFAULT_BACKOFF
  const lockTimeoutMs = opts.lockTimeoutMs ?? 5 * 60_000

  const claim = (consumerName: string): Promise<ClaimedDelivery[]> =>
    opts.db.transaction(async (tx) => {
      const claimed = await tx.query<{ id: string; event_id: string; attempt_count: number }>(
        `
        with picked as (
          select id
          from platform.event_deliveries
          where consumer = $1
            and (
              (status = 'pending' and next_attempt_at <= now())
              or (
                status = 'processing'
                and locked_at is not null
                and locked_at < now() - ($2::bigint * interval '1 millisecond')
              )
            )
          order by created_at asc
          limit $3
          for update skip locked
        )
        update platform.event_deliveries d
        set status = 'processing',
            locked_at = now(),
            locked_by = $4,
            attempt_count = d.attempt_count + 1,
            updated_at = now()
        from picked
        where d.id = picked.id
        returning d.id, d.event_id, d.attempt_count
        `,
        [consumerName, lockTimeoutMs, batchSize, opts.instanceId],
      )

      if (claimed.rows.length === 0) return []

      const eventIds = claimed.rows.map((r) => r.event_id)
      const events = await tx.query<EventRow>(
        `select * from platform.events where id = any($1::text[])`,
        [eventIds],
      )
      const eventById = new Map(events.rows.map((e) => [e.id, e]))

      const out: ClaimedDelivery[] = []
      for (const row of claimed.rows) {
        const event = eventById.get(row.event_id)
        if (!event) continue
        out.push({
          deliveryId: row.id,
          attempt: row.attempt_count,
          event: rowToEnvelope(event),
        })
      }
      return out
    })

  const markDelivered = (deliveryId: string) =>
    opts.db.query(
      `update platform.event_deliveries
       set status = 'delivered', delivered_at = now(),
           locked_at = null, locked_by = null, last_error = null, updated_at = now()
       where id = $1`,
      [deliveryId],
    )

  const markFailure = async (
    deliveryId: string,
    attempt: number,
    err: unknown,
  ): Promise<boolean> => {
    const dead = attempt >= maxAttempts
    const errText = truncateError(err)
    if (dead) {
      await opts.db.query(
        `update platform.event_deliveries
         set status = 'dead', locked_at = null, locked_by = null,
             last_error = $2, updated_at = now()
         where id = $1`,
        [deliveryId, errText],
      )
    } else {
      const delayMs = computeBackoffMs(attempt, backoff)
      await opts.db.query(
        `update platform.event_deliveries
         set status = 'pending', locked_at = null, locked_by = null,
             last_error = $2,
             next_attempt_at = now() + ($3::bigint * interval '1 millisecond'),
             updated_at = now()
         where id = $1`,
        [deliveryId, errText, delayMs],
      )
    }
    return dead
  }

  const runConsumer = async (consumer: EventConsumer): Promise<number> => {
    const claimed = await claim(consumer.name)
    for (const item of claimed) {
      const fields = {
        consumer: consumer.name,
        event_id: item.event.id,
        event_name: item.event.name,
        workspace_id: item.event.workspaceId,
        correlation_id: item.event.correlationId ?? undefined,
        attempt_count: item.attempt,
      }
      try {
        await consumer.handler(item.event)
        await markDelivered(item.deliveryId)
        log.debug("delivery ok", fields)
      } catch (err) {
        const dead = await markFailure(item.deliveryId, item.attempt, err)
        const withError = {
          ...fields,
          error: err instanceof Error ? err.message : String(err),
        }
        if (dead) log.error("delivery moved to dead", withError)
        else log.warn("delivery failed, will retry", withError)
      }
    }
    return claimed.length
  }

  return {
    consumers: opts.consumers,
    async tick() {
      let total = 0
      for (const consumer of opts.consumers) {
        total += await runConsumer(consumer)
      }
      return total
    },
  }
}
