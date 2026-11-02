import { beforeEach, describe, expect, it, vi } from "vitest"

const {
  getAuthenticatedActorMock,
  isDirectorMock,
  loadActorSupervisionScopesMock,
  loadManagedTeamScopeMock,
  canViewSupervisionRecordMock,
  sendWhatsappDocumentTemplateMock,
} = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  isDirectorMock: vi.fn(() => false),
  loadActorSupervisionScopesMock: vi.fn(async () => ["OPERACION - PUESTO"]),
  loadManagedTeamScopeMock: vi.fn(async () => ({
    scope: { userIds: new Set<string>(), emails: new Set<string>() },
    error: null,
  })),
  canViewSupervisionRecordMock: vi.fn(() => true),
  sendWhatsappDocumentTemplateMock: vi.fn(),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
  isDirector: isDirectorMock,
}))

vi.mock("@/lib/manager-hierarchy", () => ({
  createEmptyManagedTeamScope: () => ({ userIds: new Set<string>(), emails: new Set<string>() }),
  loadManagedTeamScope: loadManagedTeamScopeMock,
}))

vi.mock("@/lib/supervision-visibility", () => ({
  loadActorSupervisionScopes: loadActorSupervisionScopesMock,
  canViewSupervisionRecord: canViewSupervisionRecordMock,
}))

vi.mock("@/lib/whatsapp-cloud-api", () => ({
  sendWhatsappDocumentTemplate: sendWhatsappDocumentTemplateMock,
}))

import { POST } from "@/app/api/supervisions/whatsapp/route"

const supervisionId = "11111111-1111-4111-8111-111111111111"

function createAdminStub() {
  const inserts: unknown[] = []
  return {
    inserts,
    client: {
      from(table: string) {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle() {
                    if (table === "supervisions") {
                      return Promise.resolve({
                        data: {
                          id: supervisionId,
                          supervisor_id: "actor-l2",
                          operation_name: "OPERACION",
                          review_post: "PUESTO",
                          officer_name: "Oficial Prueba",
                          status: "CUMPLIM",
                        },
                        error: null,
                      })
                    }
                    return Promise.resolve({
                      data: {
                        id: "recipient-l3",
                        first_name: "Gerencia",
                        email: "gerencia@example.com",
                        assigned: "OPERACION - PUESTO",
                        role_level: 3,
                        status: "Activo",
                        whatsapp_phone: "+506 8974-5836",
                      },
                      error: null,
                    })
                  },
                }
              },
            }
          },
          insert(values: unknown) {
            inserts.push({ table, values })
            return Promise.resolve({ error: null })
          },
        }
      },
    },
  }
}

function createRequest() {
  return new Request("http://localhost/api/supervisions/whatsapp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ supervisionId, recipientUserId: "recipient-l3" }),
  })
}

describe("POST /api/supervisions/whatsapp", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    canViewSupervisionRecordMock.mockReturnValue(true)
    sendWhatsappDocumentTemplateMock.mockResolvedValue({
      ok: true,
      messageId: "wamid.test",
      messageStatus: "accepted",
    })
  })

  it("sends an authorized PDF and records the Meta message", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: {
        uid: "auth-l2",
        userId: "actor-l2",
        email: "supervisor@example.com",
        roleLevel: 2,
        customPermissions: [],
      },
      error: null,
      status: 200,
    })

    const response = await POST(createRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true, recipient: "Gerencia", messageId: "wamid.test" })
    expect(sendWhatsappDocumentTemplateMock).toHaveBeenCalledWith(expect.objectContaining({
      toPhone: "50689745836",
      document: expect.any(Blob),
      filename: expect.stringMatching(/^HO_BOLETA_SUPERVISION_.*\.pdf$/),
      actionTarget: { entityType: "supervision", entityId: supervisionId },
    }))
    expect(admin.inserts).toEqual([
      expect.objectContaining({
        table: "whatsapp_outbound_messages",
        values: expect.objectContaining({
          context: `supervision:new:${supervisionId}`,
          meta_message_id: "wamid.test",
          status: "sent",
        }),
      }),
    ])
  })

  it("rejects L1 users before reading the upload", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l1", userId: "actor-l1", email: "l1@example.com", roleLevel: 1 },
      error: null,
      status: 200,
    })

    const response = await POST(createRequest())

    expect(response.status).toBe(403)
    expect(sendWhatsappDocumentTemplateMock).not.toHaveBeenCalled()
  })

  it("rejects a boleta outside the actor scope", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l2", userId: "actor-l2", email: "l2@example.com", roleLevel: 2 },
      error: null,
      status: 200,
    })
    canViewSupervisionRecordMock.mockReturnValue(false)

    const response = await POST(createRequest())

    expect(response.status).toBe(403)
    expect(sendWhatsappDocumentTemplateMock).not.toHaveBeenCalled()
  })

  it("rejects a recipient who cannot view the boleta", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l2", userId: "actor-l2", email: "l2@example.com", roleLevel: 2 },
      error: null,
      status: 200,
    })
    canViewSupervisionRecordMock
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)

    const response = await POST(createRequest())

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({ error: "El destinatario no tiene acceso a esta boleta." })
    expect(sendWhatsappDocumentTemplateMock).not.toHaveBeenCalled()
  })
})