import { describe, expect, it } from "vitest"
import { z } from "zod"
import type { EventDb, QueryResult } from "../db"
import { defineEvent } from "../defineEvent"
import { createEventClient } from "../emitter"
import { createEventRegistry } from "../registry"

function fakeDb() {
  const calls: { sql: string; params?: unknown[] }[] = []
  const db: EventDb = {
    async query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
      calls.push({ sql, params })
      return {
        rows: [{ created_at: new Date("2026-01-01T00:00:00.000Z") }] as unknown as T[],
      }
    },
  }
  return { db, calls }
}

describe("createEventClient.emit", () => {
  it("inserts one event row and returns an envelope", async () => {
    const { db, calls } = fakeDb()
    const client = createEventClient({
      source: "test",
      now: () => new Date("2026-01-01T00:00:00.000Z"),
    })

    const env = await client.emit(db, {
      name: "consignment.delivered",
      workspaceId: "ws_1",
      actorId: "usr_1",
      payload: { consignmentId: "con_1" },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.sql).toContain("insert into platform.events")
    // 11 bound params (the rest are SQL literals)
    expect(calls[0]?.params).toHaveLength(11)
    expect(env.name).toBe("consignment.delivered")
    expect(env.workspaceId).toBe("ws_1")
    expect(env.version).toBe(1)
    expect(env.source).toBe("test")
    expect(env.id.startsWith("evt_")).toBe(true)
    expect(env.createdAt).toBe("2026-01-01T00:00:00.000Z")
  })

  it("supports the (tx, name, input) convenience overload", async () => {
    const { db } = fakeDb()
    const client = createEventClient({ source: "test" })
    const env = await client.emit(db, "user.invited", {
      workspaceId: "ws_1",
      payload: { email: "a@b.com" },
    })
    expect(env.name).toBe("user.invited")
    expect(env.payload).toEqual({ email: "a@b.com" })
  })

  it("uses the registry's latest version when version is omitted", async () => {
    const { db } = fakeDb()
    const def = defineEvent({
      name: "vehicle.created",
      version: 3,
      schema: z.object({ vehicleId: z.string() }),
    })
    const registry = createEventRegistry([def], { onUnknown: "allow" })
    const client = createEventClient({ source: "test", registry })
    const env = await client.emit(db, {
      name: "vehicle.created",
      workspaceId: "ws_1",
      payload: { vehicleId: "v1" },
    })
    expect(env.version).toBe(3)
  })

  it("rejects invalid payloads when a registry is provided", async () => {
    const { db } = fakeDb()
    const def = defineEvent({
      name: "user.invited",
      version: 1,
      schema: z.object({ email: z.string().email() }),
    })
    const registry = createEventRegistry([def], { onUnknown: "reject" })
    const client = createEventClient({ source: "test", registry })

    await expect(
      client.emit(db, {
        name: "user.invited",
        workspaceId: "ws_1",
        payload: { email: "not-an-email" },
      }),
    ).rejects.toThrow(/invalid payload/i)
  })

  it("requires workspaceId", async () => {
    const { db, calls } = fakeDb()
    const client = createEventClient({ source: "test" })
    await expect(
      client.emit(db, { name: "x.y", workspaceId: "", payload: {} }),
    ).rejects.toThrow(/workspaceId/)
    expect(calls).toHaveLength(0)
  })
})
