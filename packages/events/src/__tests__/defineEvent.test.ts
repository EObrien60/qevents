import { describe, expect, it } from "vitest"
import { z } from "zod"
import { defineEvent } from "../defineEvent"

describe("defineEvent", () => {
  it("accepts valid dot-notation names", () => {
    const d = defineEvent({
      name: "consignment.delivered",
      version: 1,
      schema: z.object({ consignmentId: z.string() }),
    })
    expect(d.name).toBe("consignment.delivered")
    expect(d.version).toBe(1)
  })

  it("accepts underscores inside a segment", () => {
    expect(() =>
      defineEvent({ name: "job_card.closed", version: 1, schema: z.object({}) }),
    ).not.toThrow()
  })

  it("rejects invalid names", () => {
    expect(() =>
      defineEvent({ name: "Consignment Delivered", version: 1, schema: z.object({}) }),
    ).toThrow(/invalid event name/i)
    expect(() =>
      defineEvent({ name: "send_email!", version: 1, schema: z.object({}) }),
    ).toThrow(/invalid event name/i)
    expect(() =>
      defineEvent({ name: ".leading", version: 1, schema: z.object({}) }),
    ).toThrow(/invalid event name/i)
  })

  it("rejects invalid versions", () => {
    expect(() =>
      defineEvent({ name: "a.b", version: 0, schema: z.object({}) }),
    ).toThrow(/version/i)
    expect(() =>
      defineEvent({ name: "a.b", version: 1.5, schema: z.object({}) }),
    ).toThrow(/version/i)
  })
})
