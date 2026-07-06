import type { EventDb } from "./db"
import { newId } from "./ids"
import type { EventRegistry } from "./registry"
import type { EventEnvelope } from "./types"

export type EmitInput<TPayload = unknown> = {
  name: string
  version?: number
  source?: string
  workspaceId: string
  actorId?: string | null
  correlationId?: string | null
  causationId?: string | null
  occurredAt?: Date | string
  payload: TPayload
  metadata?: Record<string, unknown>
}

export type EventClientOptions = {
  /** Default `source` recorded on events, e.g. "qhaul". */
  source: string
  /** Optional registry. When present, payloads are validated before insert. */
  registry?: EventRegistry
  /** Id prefix for generated event ids (default "evt"). */
  idPrefix?: string
  /** Injectable clock, mainly for tests. */
  now?: () => Date
}

export type EventClient = {
  emit<TPayload>(
    tx: EventDb,
    input: EmitInput<TPayload>,
  ): Promise<EventEnvelope<TPayload>>
  emit<TPayload>(
    tx: EventDb,
    name: string,
    input: Omit<EmitInput<TPayload>, "name">,
  ): Promise<EventEnvelope<TPayload>>
}

const toIso = (value: Date | string | undefined, fallback: Date): string => {
  if (value == null) return fallback.toISOString()
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

// Insert-only. This is the one and only side effect of emit: a row in the
// outbox. No HTTP, no email, no subscriber calls, no other tables.
const INSERT_SQL = `
insert into platform.events
  (id, name, version, source, workspace_id, actor_id,
   correlation_id, causation_id, occurred_at, payload, metadata,
   status, attempt_count, next_attempt_at)
values
  ($1, $2, $3, $4, $5, $6,
   $7, $8, $9, $10::jsonb, $11::jsonb,
   'pending', 0, now())
returning created_at
`

/**
 * Create an emitter bound to a source. emit() runs a single INSERT using the
 * caller-supplied transaction handle, so the domain write and the event commit
 * atomically together. If the surrounding transaction rolls back, the event
 * never existed.
 */
export function createEventClient(opts: EventClientOptions): EventClient {
  const now = opts.now ?? (() => new Date())
  const idPrefix = opts.idPrefix ?? "evt"

  const emit = async (
    tx: EventDb,
    inputOrName: EmitInput | string,
    maybeInput?: Omit<EmitInput, "name">,
  ): Promise<EventEnvelope> => {
    const input: EmitInput =
      typeof inputOrName === "string"
        ? { ...(maybeInput as Omit<EmitInput, "name">), name: inputOrName }
        : inputOrName

    if (!input.workspaceId) {
      throw new Error(`events.emit: workspaceId is required (event "${input.name}")`)
    }

    const source = input.source ?? opts.source
    const version =
      input.version ?? opts.registry?.latestVersion(input.name) ?? 1

    if (opts.registry) {
      const result = opts.registry.validate(input.name, version, input.payload)
      if (!result.ok) {
        throw new Error(
          `events.emit: invalid payload for ${input.name}@${version}: ${result.error}`,
        )
      }
    }

    const nowDate = now()
    const id = newId(idPrefix)
    const occurredAt = toIso(input.occurredAt, nowDate)
    const metadata = input.metadata ?? {}

    const res = await tx.query<{ created_at: string | Date }>(INSERT_SQL, [
      id,
      input.name,
      version,
      source,
      input.workspaceId,
      input.actorId ?? null,
      input.correlationId ?? null,
      input.causationId ?? null,
      occurredAt,
      JSON.stringify(input.payload ?? {}),
      JSON.stringify(metadata),
    ])

    const createdRaw = res.rows[0]?.created_at ?? nowDate
    const createdAt =
      createdRaw instanceof Date
        ? createdRaw.toISOString()
        : new Date(createdRaw).toISOString()

    return {
      id,
      name: input.name,
      version,
      source,
      workspaceId: input.workspaceId,
      actorId: input.actorId ?? null,
      correlationId: input.correlationId ?? null,
      causationId: input.causationId ?? null,
      occurredAt,
      createdAt,
      payload: input.payload,
      metadata,
    }
  }

  return { emit: emit as EventClient["emit"] }
}
