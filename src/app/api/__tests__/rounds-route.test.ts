import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock, isDirectorMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  isDirectorMock: vi.fn((actor: { roleLevel?: number } | null) => Number(actor?.roleLevel ?? 0) >= 4),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
  isDirector: isDirectorMock,
}))

import { DELETE, PATCH, POST } from "@/app/api/rounds/route"

const ROUND_ID = "550e8400-e29b-41d4-a716-446655440000"

function createAdminStub(
  currentRoundPost = "Casa Pavas",
  operationCatalog = { id: "650e8400-e29b-41d4-a716-446655440000", operation_name: "BCR", client_name: "Casa Pavas" }
) {
  const inserts: unknown[] = []
  const updates: unknown[] = []
  const deletes: unknown[] = []
  const queries: Array<{ table: string; operation: string; filters?: Array<{ column: string; value: unknown }> }> = []
  const filters: Array<{ column: string; value: unknown }> = []

  return {
    inserts,
    updates,
    deletes,
    queries,
    client: {
      from(table: string) {
        return {
          insert(values: unknown) {
            inserts.push({ table, values })
            return Promise.resolve({ error: null })
          },
          select() {
            return {
              eq(column: string, value: unknown) {
                filters.push({ column, value })
                return this
              },
              maybeSingle() {
                const requestedId = filters.find((filter) => filter.column === "id")?.value
                queries.push({ table, operation: "select-maybeSingle", filters: [...filters] })
                filters.length = 0
                if (table === "rounds") {
                  return Promise.resolve({ data: { post: currentRoundPost }, error: null })
                }
                if (table === "operation_catalog") {
                  return Promise.resolve({
                    data: requestedId === operationCatalog.id ? operationCatalog : null,
                    error: null,
                  })
                }
                return Promise.resolve({ data: null, error: null })
              },
              then(callback: (result: { data: unknown[]; error: null }) => unknown) {
                queries.push({ table, operation: "select-then", filters: [...filters] })
                filters.length = 0
                if (table === "station_officer_authorizations") {
                  return Promise.resolve(callback({
                    data: [{
                      is_active: true,
                      valid_from: null,
                      valid_to: null,
                      operation_catalog: { operation_name: "BCR", client_name: "Casa Pavas" },
                    }],
                    error: null,
                  }))
                }
                return Promise.resolve(callback({ data: [], error: null }))
              },
            }
          },
          update(values: unknown) {
            return {
              eq(column: string, value: string) {
                updates.push({ table, values, column, value })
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

describe("/api/rounds", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("creates a round definition for L4", async () => {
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

    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ROUND_ID, name: "Ronda Norte", post: "Casa Pavas", status: "Activa" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true })
    expect(admin.inserts).toEqual([
      expect.objectContaining({
        table: "rounds",
        values: expect.objectContaining({ id: ROUND_ID, name: "Ronda Norte", post: "Casa Pavas" }),
      }),
    ])
  })

  it("updates a round definition for L4", async () => {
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

    const response = await PATCH(new Request("http://localhost/api/rounds", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ROUND_ID, status: "Inactiva", checkpoints: [{ name: "P1" }] }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true })
    expect(admin.updates).toEqual([
      expect.objectContaining({
        table: "rounds",
        column: "id",
        value: ROUND_ID,
        values: expect.objectContaining({ status: "Inactiva", checkpoints: [{ name: "P1" }] }),
      }),
    ])
  })

  it("rejects non-L4 deletion attempts", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l3",
        userId: "local-l3",
        email: "manager@demo.test",
        firstName: "Gerente",
        status: "Activo",
        assigned: null,
        roleLevel: 3,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await DELETE(new Request("http://localhost/api/rounds", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ROUND_ID }),
    }))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ error: "Solo L4 puede administrar definiciones de ronda." })
    expect(admin.deletes).toEqual([])
  })

  it("allows L3 creation for authorized post scope", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l3",
        userId: "local-l3",
        email: "manager@demo.test",
        firstName: "Gerente",
        status: "Activo",
        assigned: "BCR | Casa Pavas",
        roleLevel: 3,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ROUND_ID, name: "Ronda Sur", post: "Casa Pavas", status: "Activa" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true })
    expect(admin.inserts).toHaveLength(1)
  })

  it("rejects L2/L3 creation outside authorized scope", async () => {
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

    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ROUND_ID, name: "Ronda Centro", post: "Otro Puesto", status: "Activa" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ error: "La operación o el puesto de la ronda está fuera de su dominio autorizado." })
    expect(admin.inserts).toHaveLength(0)
  })

  it("rejects L2/L3 operation metadata outside the authorized operation", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l2",
        userId: "local-l2",
        email: "supervisor@demo.test",
        status: "Activo",
        assigned: "BCR | Casa Pavas",
        roleLevel: 2,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: ROUND_ID,
        name: "Ronda manipulada",
        post: "Casa Pavas",
        operation_id: "INS",
        status: "Activa",
      }),
    }))

    expect(response.status).toBe(403)
    expect(admin.inserts).toHaveLength(0)
  })

  it("rejects unknown fields instead of passing them to service_role", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l4", userId: "local-l4", email: "director@demo.test", status: "Activo", assigned: null, roleLevel: 4, customPermissions: [] },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Ronda", post: "Casa Pavas", created_by: "attacker" }),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: "Campo no permitido: created_by." })
    expect(admin.inserts).toEqual([])
  })

  it("accepts the current form payload and checkpoint aliases without trusting created_at", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l4", userId: "local-l4", email: "director@demo.test", status: "Activo", assigned: null, roleLevel: 4, customPermissions: [] },
      error: null,
      status: 200,
    })

    const createdAt = "2026-11-02T12:00:00.000Z"
    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: ROUND_ID, name: " Ronda Norte ", post: "Casa Pavas", status: "Activa",
        frequency: "Cada 30 minutos", operation_id: "BCR", puesto_base: "Casa Pavas",
        instructions: null, created_at: createdAt,
        checkpoints: [{ name: "Portón", lat: 9.9, lng: -84.1, qrCodes: ["QR-1"], nfc_codes: ["NFC-1"] }],
      }),
    }))

    expect(response.status).toBe(200)
    expect(admin.inserts).toEqual([expect.objectContaining({
      values: expect.objectContaining({
        id: ROUND_ID, name: "Ronda Norte",
        checkpoints: [{ name: "Portón", lat: 9.9, lng: -84.1, qrCodes: ["QR-1"], nfc_codes: ["NFC-1"] }],
      }),
    })])
    expect((admin.inserts[0] as { values: Record<string, unknown> }).values).not.toHaveProperty("created_at")
  })

  it("persists the canonical operation catalog reference for new rounds", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l4", userId: "local-l4", email: "director@demo.test", status: "Activo", assigned: null, roleLevel: 4, customPermissions: [] },
      error: null,
      status: 200,
    })

    const operationCatalogId = "650e8400-e29b-41d4-a716-446655440000"
    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: ROUND_ID,
        name: "Ronda Norte",
        post: "Casa Pavas",
        operation_id: "texto legado alterado",
        operation_catalog_id: operationCatalogId,
        status: "Activa",
      }),
    }))

    expect(response.status).toBe(200)
    expect(admin.inserts[0]).toEqual(expect.objectContaining({
      values: expect.objectContaining({
        operation_id: "BCR",
        operation_catalog_id: operationCatalogId,
      }),
    }))
  })

  it("rejects a post that does not belong to the selected operation", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l4", userId: "local-l4", email: "director@demo.test", status: "Activo", assigned: null, roleLevel: 4, customPermissions: [] },
      error: null,
      status: 200,
    })

    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ronda Norte",
        post: "Otro Puesto",
        operation_catalog_id: "650e8400-e29b-41d4-a716-446655440000",
        status: "Activa",
      }),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: "El puesto no pertenece a la operación seleccionada." })
  })

  it("does not persist a manipulated but valid created_at value", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l4", userId: "local-l4", email: "director@demo.test", status: "Activo", assigned: null, roleLevel: 4, customPermissions: [] },
      error: null,
      status: 200,
    })
    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST",
      body: JSON.stringify({ name: "Ronda", post: "Casa Pavas", created_at: "2000-01-01T00:00:00.000Z" }),
    }))

    expect(response.status).toBe(200)
    expect((admin.inserts[0] as { values: Record<string, unknown> }).values).not.toHaveProperty("created_at")
  })

  it("rejects invalid types, states, coordinates and empty patches", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l4", userId: "local-l4", email: "director@demo.test", status: "Activo", assigned: null, roleLevel: 4, customPermissions: [] },
      error: null,
      status: 200,
    })
    const requests = [
      { id: ROUND_ID, status: "Borrada" },
      { id: ROUND_ID, checkpoints: [{ name: "P1", lat: 91 }] },
      { id: ROUND_ID, name: 123 },
      { id: ROUND_ID },
    ]
    for (const payload of requests) {
      const response = await PATCH(new Request("http://localhost/api/rounds", { method: "PATCH", body: JSON.stringify(payload) }))
      expect(response.status).toBe(400)
    }
    expect(admin.updates).toEqual([])
  })

  it("rejects L1 writes", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l1", userId: "local-l1", email: "officer@demo.test", status: "Activo", assigned: "BCR | Casa Pavas", roleLevel: 1, customPermissions: [] },
      error: null,
      status: 200,
    })
    const response = await POST(new Request("http://localhost/api/rounds", {
      method: "POST", body: JSON.stringify({ name: "Ronda", post: "Casa Pavas" }),
    }))
    expect(response.status).toBe(403)
    expect(admin.inserts).toEqual([])
  })

  it("allows a partial L2 patch only when current and resulting posts are authorized", async () => {
    const admin = createAdminStub("Casa Pavas")
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l2", userId: "local-l2", email: "supervisor@demo.test", status: "Activo", assigned: "BCR | Casa Pavas", roleLevel: 2, customPermissions: [] },
      error: null,
      status: 200,
    })
    const response = await PATCH(new Request("http://localhost/api/rounds", {
      method: "PATCH", body: JSON.stringify({ id: ROUND_ID, frequency: "Cada hora" }),
    }))
    expect(response.status).toBe(200)
    expect(admin.updates).toHaveLength(1)
  })

  it("rejects an L2 patch when the current round is outside scope", async () => {
    const admin = createAdminStub("Otro Puesto")
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l2", userId: "local-l2", email: "supervisor@demo.test", status: "Activo", assigned: "BCR | Casa Pavas", roleLevel: 2, customPermissions: [] },
      error: null,
      status: 200,
    })
    const response = await PATCH(new Request("http://localhost/api/rounds", {
      method: "PATCH", body: JSON.stringify({ id: ROUND_ID, post: "Casa Pavas" }),
    }))
    expect(response.status).toBe(403)
    expect(admin.updates).toEqual([])
  })

  it("rejects an L2 patch that moves an authorized round outside scope", async () => {
    const admin = createAdminStub("Casa Pavas")
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l2", userId: "local-l2", email: "supervisor@demo.test", status: "Activo", assigned: "BCR | Casa Pavas", roleLevel: 2, customPermissions: [] },
      error: null,
      status: 200,
    })
    const response = await PATCH(new Request("http://localhost/api/rounds", {
      method: "PATCH", body: JSON.stringify({ id: ROUND_ID, post: "Otro Puesto" }),
    }))
    expect(response.status).toBe(403)
    expect(admin.updates).toEqual([])
  })
})
