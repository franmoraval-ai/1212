import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock, getAuthorizedRoundSessionMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  getAuthorizedRoundSessionMock: vi.fn(),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
}))

vi.mock("@/lib/round-session-access", () => ({
  getAuthorizedRoundSession: getAuthorizedRoundSessionMock,
}))

import { POST } from "@/app/api/rounds/sessions/[sessionId]/finish/route"

function createAdminStub() {
  const updates: Record<string, unknown>[] = []
  return {
    updates,
    client: {
      from(table: string) {
        if (table === "rounds") {
          const query = {
            select: vi.fn(),
            eq: vi.fn(),
            maybeSingle: vi.fn(async () => ({
              data: {
                id: "round-1",
                checkpoints: [{ id: "cp-1" }, { id: "cp-2" }, { id: "cp-3" }],
              },
              error: null,
            })),
          }
          query.select.mockReturnValue(query)
          query.eq.mockReturnValue(query)
          return query
        }
        if (table === "round_checkpoint_events") {
          const query = {
            select: vi.fn(),
            eq: vi.fn(),
          }
          query.select.mockReturnValue(query)
          query.eq
            .mockReturnValueOnce(query)
            .mockResolvedValueOnce({
              data: [
                { checkpoint_id: "cp-1", event_type: "checkpoint_match" },
                { checkpoint_id: "cp-1", event_type: "checkpoint_match" },
              ],
              error: null,
            })
          return query
        }
        if (table === "round_sessions") {
          return {
            update(values: Record<string, unknown>) {
              updates.push(values)
              return {
                eq: vi.fn(async () => ({ error: null })),
              }
            },
          }
        }
        throw new Error(`Unexpected table: ${table}`)
      },
    },
  }
}

describe("/api/rounds/sessions/[sessionId]/finish", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("derives completion and ignores a requested completed status", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l1", userId: "officer-1", roleLevel: 1, status: "Activo" },
      error: null,
      status: 200,
    })
    getAuthorizedRoundSessionMock.mockResolvedValue({
      session: {
        id: "session-1",
        round_id: "round-1",
        officer_id: "officer-1",
        status: "in_progress",
      },
      status: 200,
      error: null,
    })

    const response = await POST(new Request("http://localhost/api/rounds/sessions/session-1/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "completed",
        endedAt: "2000-01-01T00:00:00.000Z",
        checkpointsTotal: 1,
        checkpointsCompleted: 1,
      }),
    }), { params: Promise.resolve({ sessionId: "session-1" }) })

    expect(response.status).toBe(200)
    expect(admin.updates).toEqual([
      expect.objectContaining({
        status: "partial",
        checkpoints_total: 3,
        checkpoints_completed: 1,
        ended_at: expect.any(String),
      }),
    ])
  })

  it("rejects client-owned finish fields", async () => {
    const admin = createAdminStub()
    getAuthenticatedActorMock.mockResolvedValue({
      admin: admin.client,
      actor: { uid: "auth-l1", userId: "officer-1", roleLevel: 1, status: "Activo" },
      error: null,
      status: 200,
    })
    getAuthorizedRoundSessionMock.mockResolvedValue({
      session: { id: "session-1", round_id: "round-1", officer_id: "officer-1", status: "in_progress" },
      status: 200,
      error: null,
    })

    const response = await POST(new Request("http://localhost/api/rounds/sessions/session-1/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed", ended_at: "2000-01-01T00:00:00.000Z" }),
    }), { params: Promise.resolve({ sessionId: "session-1" }) })

    expect(response.status).toBe(400)
    expect(admin.updates).toHaveLength(0)
  })
})
