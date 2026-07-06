import type { ZodType } from "zod"

/**
 * Lifecycle of a row in platform.events.
 *
 * pending    -> not yet dispatched to consumer deliveries
 * processing -> claimed by a dispatcher (transient, within one tx)
 * dispatched -> delivery rows have been created
 * failed     -> reserved for future manual/operational use
 * dead       -> gave up (reserved; events currently never dead-letter, deliveries do)
 */
export type EventStatus =
  | "pending"
  | "processing"
  | "dispatched"
  | "failed"
  | "dead"

/**
 * Lifecycle of a row in platform.event_deliveries.
 *
 * pending    -> waiting to be delivered to its consumer
 * processing -> claimed by a worker and being handled
 * delivered  -> handler succeeded
 * failed     -> reserved for future operational use
 * dead       -> exceeded max attempts, no longer retried automatically
 * skipped    -> deliberately not delivered (reserved)
 */
export type DeliveryStatus =
  | "pending"
  | "processing"
  | "delivered"
  | "failed"
  | "dead"
  | "skipped"

/**
 * The canonical shape every event travels in. Product code never constructs
 * this directly; it comes back from emit() and is passed to consumers.
 */
export type EventEnvelope<TPayload = unknown> = {
  id: string
  name: string
  version: number

  source: string

  workspaceId: string
  actorId?: string | null

  correlationId?: string | null
  causationId?: string | null

  occurredAt: string
  createdAt: string

  payload: TPayload
  metadata?: Record<string, unknown>
}

/**
 * A schema-backed contract for one event name at one version.
 * Produced by defineEvent(). Deliberately free of side effects.
 */
export type EventDefinition<TPayload = unknown> = {
  name: string
  version: number
  schema: ZodType<TPayload>
}

/**
 * A consumer reacts to matching events. `events` is a list of match patterns
 * (see matchesPattern). The handler must be idempotent: delivery is at-least-once.
 */
export type EventConsumer = {
  name: string
  events: string[]
  handler: (event: EventEnvelope) => Promise<void> | void
}
