// Public surface of @obh/events. Keep this small and boring.

export type {
  EventEnvelope,
  EventDefinition,
  EventConsumer,
  EventStatus,
  DeliveryStatus,
} from "./types"

export type { EventDb, TransactionalEventDb, QueryResult } from "./db"

export { defineEvent } from "./defineEvent"

export { createEventRegistry } from "./registry"
export type {
  EventRegistry,
  UnknownEventPolicy,
  RegistryOptions,
  ValidationResult,
} from "./registry"

export { createEventClient } from "./emitter"
export type { EventClient, EmitInput, EventClientOptions } from "./emitter"

export { createEventDispatcher } from "./dispatcher"
export type {
  EventDispatcher,
  DispatcherOptions,
  DispatcherConsumer,
} from "./dispatcher"

export { createConsumerRunner, matchesPattern, consumerMatches } from "./consumers"
export type { ConsumerRunner, ConsumerRunnerOptions } from "./consumers"

export { computeBackoffMs, DEFAULT_BACKOFF } from "./backoff"
export type { BackoffOptions } from "./backoff"

export { createLogger } from "./logger"
export type { Logger, LogLevel, LogFields } from "./logger"

export { newId } from "./ids"

export { pgAdapter } from "./adapters/pg"

export { runMigrations, migrations, INIT_SQL } from "./migrations"
export type { Migration } from "./migrations"
