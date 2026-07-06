import type { ZodType } from "zod"
import type { EventDefinition } from "./types"

// Lowercase dot notation, optional underscores inside a segment.
// Good: consignment.delivered, job_card.closed, pod.uploaded
// Bad:  Consignment Delivered, send_email!, .leading, trailing.
const NAME_RE = /^[a-z0-9]+(?:[._][a-z0-9]+)*$/

/**
 * Declare an event contract. Events are facts, not commands: name them in the
 * past tense (consignment.delivered), never as instructions (send_email).
 *
 *   export const ConsignmentDelivered = defineEvent({
 *     name: "consignment.delivered",
 *     version: 1,
 *     schema: z.object({ consignmentId: z.string() }),
 *   })
 */
export function defineEvent<TPayload>(def: {
  name: string
  version: number
  schema: ZodType<TPayload>
}): EventDefinition<TPayload> {
  if (!NAME_RE.test(def.name)) {
    throw new Error(
      `Invalid event name "${def.name}". Use lowercase dot notation, e.g. "consignment.delivered".`,
    )
  }
  if (!Number.isInteger(def.version) || def.version < 1) {
    throw new Error(
      `Invalid version for event "${def.name}": version must be an integer >= 1.`,
    )
  }
  return { name: def.name, version: def.version, schema: def.schema }
}
