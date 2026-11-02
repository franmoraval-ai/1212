import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { flushOfflineMutations, getQueuedOfflineMutationsByTable, runMutationWithOffline } from "@/lib/offline-mutations"
import { setOfflineOwner } from "@/lib/offline-owner"

const { fetchInternalApiMock } = vi.hoisted(() => ({
  fetchInternalApiMock: vi.fn(),
}))

vi.mock("@/lib/internal-api", () => ({
  fetchInternalApi: fetchInternalApiMock,
}))

function setOffline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value: !value,
  })
}

function offlineSupabase() {
  return { auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) } } as never
}

describe("offline mutations", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
    setOffline(true)
    setOfflineOwner("auth-user-1")
    fetchInternalApiMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("dedupes recent offline inserts even when only audit timestamps change", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-01T10:00:00.000Z"))

    const request = {
      table: "incidents",
      action: "insert" as const,
      payload: {
        location: "Casa Pavas",
        description: "Novedad breve",
        createdAt: "2026-04-01T10:00:00.000Z",
      },
    }

    await runMutationWithOffline(offlineSupabase(), request)

    vi.setSystemTime(new Date("2026-04-01T10:00:30.000Z"))
    await runMutationWithOffline(offlineSupabase(), {
      ...request,
      payload: {
        ...request.payload,
        createdAt: "2026-04-01T10:00:30.000Z",
      },
    })

    expect(getQueuedOfflineMutationsByTable("incidents")).toHaveLength(1)
  })

  it("allows the same insert again after the dedupe window expires", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-01T11:00:00.000Z"))

    const request = {
      table: "internal_notes",
      action: "insert" as const,
      payload: {
        post_name: "Casa Pavas",
        detail: "Puerta verificada",
      },
    }

    await runMutationWithOffline(offlineSupabase(), request)

    vi.setSystemTime(new Date("2026-04-01T11:03:00.000Z"))
    await runMutationWithOffline(offlineSupabase(), request)

    expect(getQueuedOfflineMutationsByTable("internal_notes")).toHaveLength(2)
  })

  it("queues round reports when the backend is temporarily unavailable even if the device is online", async () => {
    setOffline(false)

    const supabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) },
      from: vi.fn(() => ({
        insert: vi.fn(async () => ({ error: { message: "Service unavailable" } })),
      })),
    } as never

    const result = await runMutationWithOffline(supabase, {
      table: "round_reports",
      action: "insert",
      payload: {
        id: "report-1",
        round_id: "round-1",
        officer_id: "auth-user-1",
      },
    })

    expect(result).toMatchObject({ ok: true, queued: true })
    expect(getQueuedOfflineMutationsByTable("round_reports")).toHaveLength(1)
  })

  it("forces queue without direct online mutation when requested", async () => {
    setOffline(false)

    const fromMock = vi.fn(() => ({
      insert: vi.fn(async () => ({ error: null })),
    }))

    const supabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) },
      from: fromMock,
    } as never

    const result = await runMutationWithOffline(supabase, {
      table: "supervisions",
      action: "insert",
      payload: {
        id: "sup-1",
        operation_name: "OPERACION UNO",
      },
      forceQueue: true,
      queueError: "fetch failed",
    })

    expect(result).toMatchObject({ ok: true, queued: true })
    expect(fromMock).not.toHaveBeenCalled()
    expect(getQueuedOfflineMutationsByTable("supervisions")).toHaveLength(1)
    expect(getQueuedOfflineMutationsByTable("supervisions")[0]?.lastError).toBe("fetch failed")
  })

  it("hides and refuses to flush another user's queue", async () => {
    await runMutationWithOffline(offlineSupabase(), {
      table: "incidents",
      action: "insert",
      payload: { id: "incident-owner-a" },
      forceQueue: true,
    })
    setOfflineOwner("auth-user-2")
    const supabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-2" } } } })) },
      from: vi.fn(),
    } as never

    expect(getQueuedOfflineMutationsByTable("incidents")).toHaveLength(0)
    await expect(flushOfflineMutations(supabase)).resolves.toMatchObject({ synced: 0, pending: 0 })
    expect((supabase as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalled()
    setOfflineOwner("auth-user-1")
    expect(getQueuedOfflineMutationsByTable("incidents")).toHaveLength(1)
  })

  it("quarantines legacy records without assigning them to the active user", () => {
    window.localStorage.setItem("ho_offline_mutation_queue_v1", JSON.stringify([{ id: "legacy", table: "incidents", action: "insert" }]))

    expect(getQueuedOfflineMutationsByTable("incidents")).toHaveLength(0)
    expect(window.localStorage.getItem("ho_offline_legacy_quarantine_v1")).toContain("legacy")
    expect(window.localStorage.getItem("ho_offline_mutation_queue_v1")).not.toContain("legacy")
  })

  it("flushes round reports before lower priority offline mutations", async () => {
    setOffline(true)

    await runMutationWithOffline(offlineSupabase(), {
      table: "incidents",
      action: "insert",
      payload: { id: "incident-1", description: "Novedad" },
    })
    await runMutationWithOffline(offlineSupabase(), {
      table: "round_reports",
      action: "insert",
      payload: { id: "report-1", round_id: "round-1", officer_id: "auth-user-1" },
    })

    setOffline(false)
    const executionOrder: string[] = []
    const supabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) },
      from: vi.fn((table: string) => ({
        insert: vi.fn(async () => {
          executionOrder.push(table)
          return { error: null }
        }),
      })),
    } as never

    const result = await flushOfflineMutations(supabase)

    expect(result).toMatchObject({ synced: 2, pending: 0, dropped: 0 })
    expect(executionOrder).toEqual(["round_reports", "incidents"])
  })

  it("flushes server-mediated mutations through their authenticated endpoint", async () => {
    await runMutationWithOffline(offlineSupabase(), {
      table: "supervisions",
      action: "insert",
      endpoint: "/api/supervisions",
      payload: {
        id: "sup-v2",
        checklist_version: 2,
        findings: [{ checklist_key: "uniform", description: "Uniforme incompleto" }],
      },
    })

    setOffline(false)
    fetchInternalApiMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const fromMock = vi.fn()

    const result = await flushOfflineMutations({ auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) }, from: fromMock } as never)

    expect(result).toMatchObject({ synced: 1, pending: 0, dropped: 0 })
    expect(fetchInternalApiMock).toHaveBeenCalledWith(
      expect.anything(),
      "/api/supervisions",
      expect.objectContaining({ method: "POST" })
    )
    expect(fromMock).not.toHaveBeenCalled()
  })
})
