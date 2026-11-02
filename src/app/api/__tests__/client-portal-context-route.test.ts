import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock, loadClientPortalScopeMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  loadClientPortalScopeMock: vi.fn(),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
}))

vi.mock("@/lib/client-portal", () => ({
  loadClientPortalScope: loadClientPortalScopeMock,
}))

import { GET } from "@/app/api/client-portal/context/route"

function createQuery(data: unknown[]) {
  const state = { inColumn: "", inValues: [] as string[], fromValue: "", toExclusiveValue: "" }
  const builder = {
    select() { return builder },
    in(column: string, values: string[]) {
      state.inColumn = column
      state.inValues = values
      return builder
    },
    gte(_column: string, value: string) {
      state.fromValue = value
      return builder
    },
    lt(_column: string, value: string) {
      state.toExclusiveValue = value
      return builder
    },
    order() { return builder },
    limit() { return Promise.resolve({ data, error: null }) },
  }
  return { builder, state }
}

describe("/api/client-portal/context", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("queries only the assigned operation posts and aggregates its KPIs", async () => {
    const supervisions = createQuery([
      { id: "s-1", review_post: "Puesto Norte", officer_name: "Ana", status: "Cumple" },
    ])
    const rounds = createQuery([
      { id: "r-1", post_name: "Puesto Norte", checkpoints_total: 4, checkpoints_completed: 3 },
    ])
    const attendance = createQuery([
      { id: "a-1", station_post_name: "Puesto Norte", check_in_at: "2026-09-30T08:00:00Z", check_out_at: "2026-09-30T16:00:00Z" },
    ])
    const queries = { supervisions, round_reports: rounds, attendance_logs: attendance }
    const admin = {
      from(table: keyof typeof queries) {
        return queries[table].builder
      },
    }

    getAuthenticatedActorMock.mockResolvedValue({
      admin,
      actor: { userId: "client-1", customPermissions: ["restricted_access", "client_portal_access"] },
      error: null,
      status: 200,
    })
    loadClientPortalScopeMock.mockResolvedValue({
      scope: {
        operationName: "OPERACION ACME",
        catalogIds: ["catalog-north", "catalog-south"],
        postNames: ["Puesto Norte", "Puesto Sur"],
      },
      error: null,
      status: 200,
    })

    const response = await GET(new Request("http://localhost/api/client-portal/context?days=30"))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(supervisions.state).toMatchObject({ inColumn: "operation_catalog_id", inValues: ["catalog-north", "catalog-south"] })
    expect(rounds.state).toMatchObject({ inColumn: "post_name", inValues: ["Puesto Norte", "Puesto Sur"] })
    expect(attendance.state).toMatchObject({ inColumn: "station_post_name", inValues: ["Puesto Norte", "Puesto Sur"] })
    expect(supervisions.state.fromValue).toMatch(/T00:00:00-06:00$/)
    expect(supervisions.state.toExclusiveValue).toMatch(/T00:00:00-06:00$/)
    expect(body).toMatchObject({
      operation: { name: "OPERACION ACME" },
      summary: {
        supervisions: 1,
        rounds: 1,
        roundCompliance: 75,
        completedShifts: 1,
        openShifts: 0,
        coveredPosts: 1,
        totalPosts: 2,
        workedHours: 8,
      },
    })
  })

  it("applies an inclusive custom date range and rejects ranges over 90 days", async () => {
    const supervisions = createQuery([])
    const rounds = createQuery([])
    const attendance = createQuery([])
    const queries = { supervisions, round_reports: rounds, attendance_logs: attendance }

    getAuthenticatedActorMock.mockResolvedValue({
      admin: { from: (table: keyof typeof queries) => queries[table].builder },
      actor: { userId: "client-1", customPermissions: ["restricted_access", "client_portal_access"] },
      error: null,
      status: 200,
    })
    loadClientPortalScopeMock.mockResolvedValue({
      scope: { operationName: "OPERACION ACME", catalogIds: ["catalog-north"], postNames: ["Puesto Norte"] },
      error: null,
      status: 200,
    })

    const response = await GET(new Request("http://localhost/api/client-portal/context?from=2026-09-01&to=2026-09-03"))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(supervisions.state).toMatchObject({
      fromValue: "2026-09-01T00:00:00-06:00",
      toExclusiveValue: "2026-09-04T00:00:00-06:00",
    })
    expect(body).toMatchObject({ windowDays: 3, dateRange: { from: "2026-09-01", to: "2026-09-03" } })

    const invalidResponse = await GET(new Request("http://localhost/api/client-portal/context?from=2026-01-01&to=2026-09-03"))
    expect(invalidResponse.status).toBe(400)
  })
})