import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getDroppedOfflineQueueItems, flushOfflineMutations, getQueuedOfflineMutationsByTable, runMutationWithOffline } from "@/lib/offline-mutations"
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

  it("queues a new mutation when an offline session refresh has no session", async () => {
    const supabase = {
      auth: {
        getSession: vi.fn(async () => ({
          data: { session: null },
          error: { name: "AuthRetryableFetchError" },
        })),
      },
    } as never

    const result = await runMutationWithOffline(supabase, {
      table: "incidents",
      action: "insert",
      payload: { id: "offline-refresh-incident", description: "Novedad offline" },
    })

    expect(result).toMatchObject({ ok: true, queued: true })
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

  it("flushes legacy supervision payloads without client supervisor identity through their authenticated endpoint", async () => {
    await runMutationWithOffline(offlineSupabase(), {
      table: "supervisions",
      action: "insert",
      endpoint: "/api/supervisions",
      payload: {
        id: "sup-v2",
        supervisor_id: "legacy-supervisor",
        checklist_version: 2,
        findings: [{ checklist_key: "uniform", description: "Uniforme incompleto" }],
      },
    })

    setOffline(false)
    fetchInternalApiMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, id: "sup-v2" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const fromMock = vi.fn()

    const result = await flushOfflineMutations({ auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) }, from: fromMock } as never)

    expect(result).toMatchObject({ synced: 1, pending: 0, dropped: 0 })
    expect(fetchInternalApiMock).toHaveBeenCalledWith(
      expect.anything(),
      "/api/supervisions",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          id: "sup-v2",
          checklist_version: 2,
          findings: [{ checklist_key: "uniform", description: "Uniforme incompleto" }],
        }),
      })
    )
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("keeps an offline supervision isolated across A-B-A and syncs it only as its owner", async () => {
    await runMutationWithOffline(offlineSupabase(), {
      table: "supervisions",
      action: "insert",
      endpoint: "/api/supervisions",
      payload: { id: "supervision-owner-a", operation_name: "OPERACION A", supervisor_id: "auth-user-1" },
    })

    setOffline(false)
    setOfflineOwner("auth-user-2")
    const userBSupabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-2" } } } })) },
    } as never

    expect(getQueuedOfflineMutationsByTable("supervisions")).toHaveLength(0)
    await expect(flushOfflineMutations(userBSupabase)).resolves.toMatchObject({ synced: 0, pending: 0 })
    expect(fetchInternalApiMock).not.toHaveBeenCalled()

    setOfflineOwner("auth-user-1")
    fetchInternalApiMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, id: "supervision-owner-a" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const userASupabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) },
    } as never

    await expect(flushOfflineMutations(userASupabase)).resolves.toMatchObject({ synced: 1, pending: 0 })
    expect(fetchInternalApiMock).toHaveBeenCalledTimes(1)
    expect(fetchInternalApiMock).toHaveBeenCalledWith(
      userASupabase,
      "/api/supervisions",
      expect.objectContaining({ body: JSON.stringify({ id: "supervision-owner-a", operation_name: "OPERACION A" }) })
    )
    expect(getQueuedOfflineMutationsByTable("supervisions")).toHaveLength(0)
  })

  it.each([409, 503, 200])("does not discard an unconfirmed supervision after HTTP %i", async (status) => {
    await runMutationWithOffline(offlineSupabase(), {
      table: "supervisions", action: "insert", endpoint: "/api/supervisions", payload: { id: "owned" },
    })
    setOffline(false)
    fetchInternalApiMock.mockImplementation(async () => new Response(JSON.stringify({
      ok: status === 200, id: "other", error: status === 409 ? "duplicate supervision submission detected" : "Service unavailable",
    }), { status }))
    for (let i = 0; i < 9; i++) {
      expect((await flushOfflineMutations(offlineSupabase())).synced).toBe(0)
    }
    expect(status === 409 ? getDroppedOfflineQueueItems() : getQueuedOfflineMutationsByTable("supervisions")).toHaveLength(1)
  })

  it("retains a supervision after a transient synchronization failure", async () => {
    await runMutationWithOffline(offlineSupabase(), {
      table: "supervisions",
      action: "insert",
      endpoint: "/api/supervisions",
      payload: { id: "supervision-retry", operation_name: "OPERACION RETRY" },
    })

    setOffline(false)
    fetchInternalApiMock.mockResolvedValue(new Response(JSON.stringify({ error: "Service unavailable" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    }))
    const supabase = {
      auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: "auth-user-1" } } } })) },
    } as never

    await expect(flushOfflineMutations(supabase)).resolves.toMatchObject({ synced: 0, failed: 1, pending: 1 })
    expect(getQueuedOfflineMutationsByTable("supervisions")).toHaveLength(1)
    expect(getQueuedOfflineMutationsByTable("supervisions")[0]?.attempts).toBe(1)
  })
})
