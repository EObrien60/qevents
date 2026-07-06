import type { Logger } from "./logger"
import type { EventDefinition } from "./types"

/**
 * What to do when an event is emitted that the registry has never heard of.
 *   allow  -> pass through unvalidated
 *   warn   -> pass through, but log a warning
 *   reject -> refuse to emit
 * Default: reject in production, warn everywhere else.
 */
export type UnknownEventPolicy = "allow" | "warn" | "reject"

export type ValidationResult<T = unknown> =
  | { ok: true; payload: T }
  | { ok: false; error: string }

export type RegistryOptions = {
  onUnknown?: UnknownEventPolicy
  logger?: Logger
}

export type EventRegistry = {
  get(name: string, version: number): EventDefinition | undefined
  has(name: string, version: number): boolean
  latestVersion(name: string): number | undefined
  validate(name: string, version: number, payload: unknown): ValidationResult
  list(): EventDefinition[]
}

const key = (name: string, version: number) => `${name}@${version}`

const defaultPolicy = (): UnknownEventPolicy =>
  process.env.NODE_ENV === "production" ? "reject" : "warn"

/**
 * Hold the set of known event contracts and validate payloads against them.
 */
export function createEventRegistry(
  defs: EventDefinition[],
  opts: RegistryOptions = {},
): EventRegistry {
  const map = new Map<string, EventDefinition>()
  const versionsByName = new Map<string, number[]>()

  for (const d of defs) {
    const k = key(d.name, d.version)
    if (map.has(k)) throw new Error(`Duplicate event definition: ${k}`)
    map.set(k, d)
    const versions = versionsByName.get(d.name) ?? []
    versions.push(d.version)
    versionsByName.set(d.name, versions)
  }

  const policy = opts.onUnknown ?? defaultPolicy()

  return {
    get: (name, version) => map.get(key(name, version)),
    has: (name, version) => map.has(key(name, version)),
    latestVersion(name) {
      const versions = versionsByName.get(name)
      return versions && versions.length > 0 ? Math.max(...versions) : undefined
    },
    validate(name, version, payload): ValidationResult {
      const def = map.get(key(name, version))
      if (!def) {
        if (policy === "reject") {
          return {
            ok: false,
            error: `Unknown event ${key(name, version)} (registry onUnknown=\"reject\")`,
          }
        }
        if (policy === "warn") {
          opts.logger?.warn("emitting unknown event", { event_name: name, version })
        }
        return { ok: true, payload }
      }
      const parsed = def.schema.safeParse(payload)
      if (!parsed.success) {
        return { ok: false, error: parsed.error.message }
      }
      return { ok: true, payload: parsed.data }
    },
    list: () => [...map.values()],
  }
}
