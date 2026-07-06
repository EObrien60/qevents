import type { LogLevel } from "@obh/events"

export type EventdConfig = {
  databaseUrl: string
  instanceId: string
  pollIntervalMs: number
  batchSize: number
  maxAttempts: number
  logLevel: LogLevel
  source: string
  healthPort?: number
}

const int = (value: string | undefined, fallback: number): number => {
  const n = value ? Number.parseInt(value, 10) : Number.NaN
  return Number.isFinite(n) ? n : fallback
}

const LOG_LEVELS: LogLevel[] = ["debug", "info", "warn", "error"]

const logLevel = (value: string | undefined): LogLevel =>
  LOG_LEVELS.includes(value as LogLevel) ? (value as LogLevel) : "info"

/**
 * Read worker configuration from the environment. Throws if DATABASE_URL is
 * missing; everything else has a sensible default.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): EventdConfig {
  const databaseUrl = env.DATABASE_URL
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required")
  }
  return {
    databaseUrl,
    instanceId: env.EVENTD_INSTANCE_ID || `eventd-${process.pid}`,
    pollIntervalMs: int(env.EVENTD_POLL_INTERVAL_MS, 1000),
    batchSize: int(env.EVENTD_BATCH_SIZE, 100),
    maxAttempts: int(env.EVENTD_MAX_ATTEMPTS, 10),
    logLevel: logLevel(env.EVENTD_LOG_LEVEL),
    source: env.EVENTD_SOURCE || "eventd",
    healthPort: env.EVENTD_HEALTH_PORT ? int(env.EVENTD_HEALTH_PORT, 0) : undefined,
  }
}
