import { defineEvent, type EventDefinition } from "@obh/events"
import { z } from "zod"

/**
 * Example event contracts. In a real deployment each product owns its own
 * definitions; these live here so the demo and worker have something concrete
 * to register. Payloads are small: ids and key snapshot fields, never whole
 * entities.
 */

// ---------------------------------------------------------------------------
// qHaul (logistics / TMS)
// ---------------------------------------------------------------------------

export const ConsignmentCreated = defineEvent({
  name: "consignment.created",
  version: 1,
  schema: z.object({
    consignmentId: z.string(),
    customerId: z.string(),
    createdAt: z.string(),
  }),
})

export const ConsignmentAssigned = defineEvent({
  name: "consignment.assigned",
  version: 1,
  schema: z.object({
    consignmentId: z.string(),
    driverId: z.string(),
    vehicleId: z.string().nullable().default(null),
    assignedAt: z.string(),
  }),
})

export const ConsignmentStatusChanged = defineEvent({
  name: "consignment.status_changed",
  version: 1,
  schema: z.object({
    consignmentId: z.string(),
    from: z.string(),
    to: z.string(),
    changedAt: z.string(),
  }),
})

export const ConsignmentDelivered = defineEvent({
  name: "consignment.delivered",
  version: 1,
  schema: z.object({
    consignmentId: z.string(),
    driverId: z.string().nullable(),
    deliveredAt: z.string(),
    podFileIds: z.array(z.string()).default([]),
  }),
})

export const PodUploaded = defineEvent({
  name: "pod.uploaded",
  version: 1,
  schema: z.object({
    podFileId: z.string(),
    consignmentId: z.string(),
    uploadedAt: z.string(),
  }),
})

export const DriverCreated = defineEvent({
  name: "driver.created",
  version: 1,
  schema: z.object({
    driverId: z.string(),
    name: z.string().optional(),
  }),
})

export const VehicleCreated = defineEvent({
  name: "vehicle.created",
  version: 1,
  schema: z.object({
    vehicleId: z.string(),
    registration: z.string().optional(),
  }),
})

export const qhaulEvents: EventDefinition[] = [
  ConsignmentCreated,
  ConsignmentAssigned,
  ConsignmentStatusChanged,
  ConsignmentDelivered,
  PodUploaded,
  DriverCreated,
  VehicleCreated,
]

// ---------------------------------------------------------------------------
// qMechanic (fleet / workshop)
// ---------------------------------------------------------------------------

export const InspectionCompleted = defineEvent({
  name: "inspection.completed",
  version: 1,
  schema: z.object({
    inspectionId: z.string(),
    vehicleId: z.string(),
    result: z.string(),
    completedAt: z.string(),
  }),
})

export const InspectionFailed = defineEvent({
  name: "inspection.failed",
  version: 1,
  schema: z.object({
    inspectionId: z.string(),
    vehicleId: z.string(),
    reason: z.string().optional(),
    failedAt: z.string(),
  }),
})

export const VehicleUpdated = defineEvent({
  name: "vehicle.updated",
  version: 1,
  schema: z.object({
    vehicleId: z.string(),
    updatedAt: z.string(),
  }),
})

export const JobCardCreated = defineEvent({
  name: "job_card.created",
  version: 1,
  schema: z.object({
    jobCardId: z.string(),
    vehicleId: z.string(),
    createdAt: z.string(),
  }),
})

export const JobCardClosed = defineEvent({
  name: "job_card.closed",
  version: 1,
  schema: z.object({
    jobCardId: z.string(),
    closedAt: z.string(),
  }),
})

export const DefectCreated = defineEvent({
  name: "defect.created",
  version: 1,
  schema: z.object({
    defectId: z.string(),
    vehicleId: z.string(),
    severity: z.string(),
  }),
})

export const qmechanicEvents: EventDefinition[] = [
  InspectionCompleted,
  InspectionFailed,
  VehicleCreated, // vehicle.created is shared across products
  VehicleUpdated,
  JobCardCreated,
  JobCardClosed,
  DefectCreated,
]

// De-duplicate by name@version so a single demo registry can hold both product
// catalogues even though vehicle.created appears in each.
const dedupe = (defs: EventDefinition[]): EventDefinition[] => {
  const seen = new Set<string>()
  const out: EventDefinition[] = []
  for (const d of defs) {
    const k = `${d.name}@${d.version}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(d)
  }
  return out
}

export const allEvents: EventDefinition[] = dedupe([...qhaulEvents, ...qmechanicEvents])
