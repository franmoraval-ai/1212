import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock, isDirectorMock, writeAuditEventMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  isDirectorMock: vi.fn((actor: { roleLevel?: number } | null) => Number(actor?.roleLevel ?? 0) >= 4),
  writeAuditEventMock: vi.fn().mockResolvedValue(true),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
  isDirector: isDirectorMock,
}))

vi.mock("@/lib/audit-log", () => ({
  writeAuditEvent: writeAuditEventMock,
}))

import { DELETE, PATCH } from "@/app/api/personnel/users/route"

function createAdminStub(userRoleLevel = 1) {
  const updates: unknown[] = []
  const deletes: unknown[] = []
  const authUpdates: unknown[] = []
  const authDeletes: unknown[] = []
  const userRows = new Map<string, { id: string; role_level: number; status: string; manager_user_id: string | null; email: string }>([
    ["user-1", { id: "user-1", role_level: userRoleLevel, status: "Activo", manager_user_id: null, email: "old@hoseguridad.com" }],
    ["manager-1", { id: "manager-1", role_level: 3, status: "Activo", manager_user_id: null, email: "manager@hoseguridad.com" }],
  ])

  return {
    updates,
    deletes,
    authUpdates,
    authDeletes,
    client: {
      auth: {
        admin: {
          getUserById(id: string) {
            return Promise.resolve({ data: { user: id === "user-1" ? { id, email: "old@hoseguridad.com" } : null }, error: id === "user-1" ? null : { message: "User not found" } })
          },
          listUsers() {
            return Promise.resolve({ data: { users: [] }, error: null })
          },
          updateUserById(id: string, values: unknown) {
            authUpdates.push({ id, values })
            return Promise.resolve({ data: { user: { id } }, error: null })
          },
          deleteUser(id: string) {
            authDeletes.push(id)
            return Promise.resolve({ error: null })
          },
        },
      },
      from(table: string) {
        return {
          select() {
            const filters = new Map<string, string>()
            const query = {
              eq(column: string, value: string) {
                filters.set(column, value)
                return query
              },
              ilike(column: string, value: string) {
                filters.set(column, value)
                return query
              },
              limit() {
                return query
              },
              maybeSingle() {
                const id = filters.get("id")
                const email = filters.get("email")?.toLowerCase()
                const data = id
                  ? userRows.get(id) ?? null
                  : Array.from(userRows.values()).find((row) => row.email.toLowerCase() === email) ?? null
                return Promise.resolve({ data, error: null })
              },
            }
            return query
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

describe("/api/personnel/users", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("updates role and status for L4 user management", async () => {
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

    const response = await PATCH(new Request("http://localhost/api/personnel/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "user-1", roleLevel: 2, status: "Inactivo" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true })
    expect(admin.updates).toEqual([
      expect.objectContaining({
        table: "users",
        column: "id",
        value: "user-1",
        values: expect.objectContaining({ role_level: 2, status: "Inactivo" }),
      }),
    ])
    expect(writeAuditEventMock).toHaveBeenCalledWith(
      admin.client,
      expect.objectContaining({ userId: "local-l4" }),
      expect.objectContaining({ action: "personnel.user.updated", resourceId: "user-1" }),
      expect.any(Request)
    )
  })

  it("rejects non-L4 management attempts", async () => {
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

    const response = await PATCH(new Request("http://localhost/api/personnel/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "user-1", status: "Activo" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ error: "Solo nivel 4 puede administrar usuarios." })
    expect(admin.updates).toEqual([])
  })

  it("deletes a user for L4 management", async () => {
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

    const response = await DELETE(new Request("http://localhost/api/personnel/users", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "user-1" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true })
    expect(admin.deletes).toEqual([
      expect.objectContaining({
        table: "users",
        column: "id",
        value: "user-1",
      }),
    ])
    expect(admin.authDeletes).toEqual(["user-1"])
    expect(admin.updates).toContainEqual(expect.objectContaining({
      table: "users",
      values: { status: "Inactivo" },
    }))
    expect(writeAuditEventMock).toHaveBeenCalledWith(
      admin.client,
      expect.objectContaining({ userId: "local-l4" }),
      expect.objectContaining({ action: "personnel.user.deleted", resourceId: "user-1" }),
      expect.any(Request)
    )
  })

  it("requires L2 supervisors to use account-scoped managers", async () => {
    const admin = createAdminStub(2)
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

    const response = await PATCH(new Request("http://localhost/api/personnel/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "user-1", managerUserId: "manager-1" }),
    }))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ error: "Los L2 deben configurar su L3 por cuenta." })
    expect(admin.updates).toEqual([])
  })

  it("updates a legacy profile email using the Auth account matched by current email", async () => {
    const admin = createAdminStub()
    admin.client.auth.admin.getUserById = vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "User not found" } })
    admin.client.auth.admin.listUsers = vi.fn().mockResolvedValue({
      data: { users: [{ id: "auth-user-1", email: "old@hoseguridad.com" }] },
      error: null,
    })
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

    const response = await PATCH(new Request("http://localhost/api/personnel/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "user-1", email: "new@hoseguridad.com" }),
    }))

    expect(response.status).toBe(200)
    expect(admin.authUpdates).toContainEqual({
      id: "auth-user-1",
      values: { email: "new@hoseguridad.com", email_confirm: true },
    })
    expect(admin.updates).toContainEqual(expect.objectContaining({
      table: "users",
      values: expect.objectContaining({ email: "new@hoseguridad.com" }),
      column: "id",
      value: "user-1",
    }))
  })
})