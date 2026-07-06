import { describe, expect, it } from "vitest"
import { consumerMatches, matchesPattern } from "../consumers"

describe("matchesPattern", () => {
  it("wildcard matches everything", () => {
    expect(matchesPattern("*", "anything.happened")).toBe(true)
    expect(matchesPattern("*", "x")).toBe(true)
  })

  it("matches exact names", () => {
    expect(matchesPattern("inspection.completed", "inspection.completed")).toBe(true)
    expect(matchesPattern("inspection.completed", "inspection.failed")).toBe(false)
  })

  it("matches prefix wildcards", () => {
    expect(matchesPattern("inspection.*", "inspection.completed")).toBe(true)
    expect(matchesPattern("inspection.*", "inspection.failed")).toBe(true)
    expect(matchesPattern("inspection.*", "inspection")).toBe(true)
    expect(matchesPattern("inspection.*", "vehicle.created")).toBe(false)
    expect(matchesPattern("inspection.*", "inspections.created")).toBe(false)
  })
})

describe("consumerMatches", () => {
  it("matches if any pattern matches", () => {
    const consumer = { events: ["vehicle.*", "inspection.completed"] }
    expect(consumerMatches(consumer, "inspection.completed")).toBe(true)
    expect(consumerMatches(consumer, "vehicle.updated")).toBe(true)
    expect(consumerMatches(consumer, "consignment.delivered")).toBe(false)
  })
})
