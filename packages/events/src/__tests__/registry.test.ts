import { describe, expect, it } from "vitest"
import { z } from "zod"
import { defineEvent } from "../defineEvent"
import { createEventRegistry } from "../registry"

const vehicleCreated = defineEvent({
  name: "vehicle.created",
  version: 1,
  schema: z.object({ vehicleId: z.string() }),
})

describe("createEventRegistry", () => {
  it("supports get / has / list / latestVersion", () => {
    const r = createEventRegistry([vehicleCreated])
    expect(r.get("vehicle.created", 1)).toBeDefined()
    expect(r.has("vehicle.created", 1)).toBe(true)
    expect(r.has("vehicle.created", 2)).toBe(false)
    expect(r.list()).toHaveLength(1)
    expect(r.latestVersion("vehicle.created")).toBe(1)
    expect(r.latestVersion("nope")).toBeUndefined()
  })

  it("validates known payloads against the schema", () => {
    const r = createEventRegistry([vehicleCreated])
    expect(r.validate("vehicle.created", 1, { vehicleId: "v1" }).ok).toBe(true)
    expect(r.validate("vehicle.created", 1, {}).ok).toBe(false)
  })

  it("rejects unknown events when onUnknown=reject", () => {
    const r = createEventRegistry([vehicleCreated], { onUnknown: "reject" })
    const result = r.validate("nope.happened", 1, {})
    expect(result.ok).toBe(false)
  })

  it("allows unknown events when onUnknown=allow", () => {
    const r = createEventRegistry([vehicleCreated], { onUnknown: "allow" })
    expect(r.validate("nope.happened", 1, { anything: true }).ok).toBe(true)
  })

  it("throws on duplicate definitions", () => {
    expect(() => createEventRegistry([vehicleCreated, vehicleCreated])).toThrow(
      /duplicate/i,
    )
  })

  it("tracks the latest of multiple versions", () => {
    const v2 = defineEvent({
      name: "vehicle.created",
      version: 2,
      schema: z.object({ vehicleId: z.string(), fleetId: z.string() }),
    })
    const r = createEventRegistry([vehicleCreated, v2])
    expect(r.latestVersion("vehicle.created")).toBe(2)
  })
})
