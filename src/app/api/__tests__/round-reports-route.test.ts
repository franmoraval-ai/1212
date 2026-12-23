import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock, isDirectorMock, isOfficerAuthorizedForStationMock, loadStationProfileForStationMock, validateStationDeviceMock, loadActiveStationShiftMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  isDirectorMock: vi.fn((actor: { roleLevel?: number } | null) => Number(actor?.roleLevel ?? 0) >= 4),
  isOfficerAuthorizedForStationMock: vi.fn(),
  loadStationProfileForStationMock: vi.fn(),
  validateStationDeviceMock: vi.fn(),
  loadActiveStationShiftMock: vi.fn(),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
  isDirector: isDirectorMock,
}))

vi.mock("@/lib/station-officer-authorizations", () => ({ isOfficerAuthorizedForStation: isOfficerAuthorizedForStationMock }))
vi.mock("@/lib/station-profiles", () => ({
  loadStationProfileForStation: loadStationProfileForStationMock,
  isStationProfilesSchemaMissing: () => false,
}))
vi.mock("@/lib/station-devices", () => ({ validateStationDevice: validateStationDeviceMock }))
vi.mock("@/lib/active-station-shift", () => ({ loadActiveStationShift: loadActiveStationShiftMock }))

import { DELETE, PATCH, POST } from "@/app/api/round-reports/route"

function createAdminStub(options: {
  session?: Record<string, unknown> | null
  sessionError?: { message: string } | null
  events?: Record<string, unknown>[]
} = {}) {
  const inserts: unknown[] = []
  const updates: unknown[] = []
  const deletes: unknown[] = []
  let updateCallCount = 0

  return {
    inserts,
    updates,
    deletes,
    client: {
      from(table: string) {
        if (table === "rounds") {
          const query = {
            select: vi.fn(),
            eq: vi.fn(),
            maybeSingle: vi.fn(async () => ({
              data: {
                id: "round-1",
                name: "Ronda Norte",
                post: "Casa Pavas",
                checkpoints: [{ id: "cp-1" }, { id: "cp-2" }, { id: "cp-3" }],
              },
              error: null,
            })),
          }
          query.select.mockReturnValue(query)
          query.eq.mockReturnValue(query)
          return query
        }
        if (table === "round_sessions") {
          const query = {
            select: vi.fn(),
            eq: vi.fn(),
            order: vi.fn(),
            limit: vi.fn(),
            maybeSingle: vi.fn(async () => ({
              data: options.session === undefined ? {
                id: "session-1",
                started_at: "2026-04-01T15:10:00.000Z",
                round_id: "round-1",
                officer_id: "officer-1",
                attendance_log_id: "shift-1",
              } : options.session,
              error: options.sessionError ?? null,
            })),
          }
          query.select.mockReturnValue(query)
          query.eq.mockReturnValue(query)
          query.order.mockReturnValue(query)
          query.limit.mockReturnValue(query)
          return query
        }
        if (table === "round_checkpoint_events") {
          const query = {
            select: vi.fn(),
            eq: vi.fn(),
            order: vi.fn(async () => ({
              data: options.events ?? [{
                checkpoint_id: "cp-1",
                event_type: "checkpoint_match",
                captured_at: "2026-04-01T15:20:00.000Z",
              }],
              error: null,
            })),
          }
          query.select.mockReturnValue(query)
          query.eq.mockReturnValue(query)
          return query
        }
        return {
          insert(values: unknown) {
            inserts.push({ table, values })
            return Promise.resolve({ error: null })
          },
          update(values: unknown) {
            return {
              eq(column: string, value: string) {
                updates.push({ table, values, column, value })
                updateCallCount += 1
                if (updateCallCount === 1) {
                  return Promise.resolve({ error: { message: 'column "supervisor_name" does not exist' } })
                }
                return Promise.resolve({ error: null })
              },
            }
          },
          delete() {
            return {
              eq(column: string, value: string) {
                deletes.push({ table, column, value })
                return Promise.resolve({ error: null })
              },
            }
          },
        }
      },
    },
  }
}

describe("/api/round-reports", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    isOfficerAuthorizedForStationMock.mockResolvedValue({ ok: true, isAuthorized: true, source: "catalog" })
    loadStationProfileForStationMock.mockResolvedValue({ ok: true, error: null, record: { operationCatalogId: "catalog-1", isEnabled: true, catalogIsActive: true } })
    validateStationDeviceMock.mockResolvedValue({ ok: true, status: 200, error: null, device: { id: "device-1" } })
    loadActiveStationShiftMock.mockResolvedValue({ shift: { id: "shift-1", officerUserId: "officer-1", officerName: "Oficial Uno", stationDeviceId: "device-1" }, error: null })
  })

  it("stamps the active shift officer on an L1 insert", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l1",
        userId: "local-l1",
        email: "oficial@demo.test",
        firstName: "Oficial",
        status: "Activo",
        assigned: "BCR | Casa Pavas",
        roleLevel: 1,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/round-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "report-1",
        round_id: "round-1",
        round_name: "Ronda Norte",
        post_name: "Casa Pavas",
        attendance_log_id: "shift-1",
        officer_id: "tampered",
        checkpoints_total: 3,
        checkpoints_completed: 3,
      }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true })
    expect(admin.inserts).toEqual([
      expect.objectContaining({
        table: "round_reports",
        values: expect.objectContaining({
          officer_id: "officer-1",
          officer_name: "Oficial Uno",
          attendance_log_id: "shift-1",
          station_device_id: "device-1",
          device_user_id: "auth-l1",
          round_name: "Ronda Norte",
          checkpoints_total: 3,
          checkpoints_completed: 1,
          status: "PARCIAL",
          checkpoint_logs: {
            source: "server",
            events: [expect.objectContaining({ checkpoint_id: "cp-1", event_type: "checkpoint_match" })],
          },
        }),
      }),
    ])
  })

  it("falls back when supervisor columns are missing during update", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l4",
        userId: "local-l4",
        email: "director@demo.test",
        firstName: "Directora",
        status: "Activo",
        assigned: null,
        roleLevel: 4,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await PATCH(new Request("http://localhost/api/round-reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "report-1", supervisor_name: "Directora", status: "COMPLETA" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true, warning: expect.any(String) })
    expect(admin.updates).toHaveLength(2)
    expect(admin.updates[0]).toEqual(expect.objectContaining({
      table: "round_reports",
      values: expect.objectContaining({ supervisor_name: "Directora", status: "COMPLETA" }),
    }))
    expect(admin.updates[1]).toEqual(expect.objectContaining({
      table: "round_reports",
      values: expect.not.objectContaining({ supervisor_name: expect.anything() }),
    }))
  })

  it("rejects a report when no canonical round session exists", async () => {
    const admin = createAdminStub({ session: null })
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l1",
        userId: "local-l1",
        email: "oficial@demo.test",
        firstName: "Oficial",
        status: "Activo",
        assigned: "BCR | Casa Pavas",
        roleLevel: 1,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/round-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "report-without-session",
        round_id: "round-1",
        round_name: "Ronda Norte",
        post_name: "Casa Pavas",
        attendance_log_id: "shift-1",
        checkpoints_total: 3,
        checkpoints_completed: 3,
      }),
    }))

    expect(response.status).toBe(409)
    expect(admin.inserts).toHaveLength(0)
  })

  it("rejects a report tied to a different round", async () => {
    const admin = createAdminStub({ session: null })
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l1",
        userId: "local-l1",
        email: "oficial@demo.test",
        firstName: "Oficial",
        status: "Activo",
        assigned: "BCR | Casa Pavas",
        roleLevel: 1,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/round-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "report-wrong-round",
        round_id: "round-2",
        round_name: "Otra ronda",
        post_name: "Casa Pavas",
        attendance_log_id: "shift-1",
      }),
    }))

    expect(response.status).toBe(409)
    expect(admin.inserts).toHaveLength(0)
  })

  it("rejects non-L4 delete attempts", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l2",
        userId: "local-l2",
        email: "supervisor@demo.test",
        firstName: "Supervisora",
        status: "Activo",
        assigned: "BCR | Casa Pavas",
        roleLevel: 2,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await DELETE(new Request("http://localhost/api/round-reports", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "report-1" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ error: "Solo L4 puede administrar boletas de ronda." })
    expect(admin.deletes).toEqual([])
  })
})
