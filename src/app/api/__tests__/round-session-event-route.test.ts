import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock, getAuthorizedRoundSessionMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
  getAuthorizedRoundSessionMock: vi.fn(),
}))

vi.mock("@/lib/server-auth", () => ({ getAuthenticatedActor: getAuthenticatedActorMock }))
vi.mock("@/lib/round-session-access", () => ({ getAuthorizedRoundSession: getAuthorizedRoundSessionMock }))

import { POST } from "@/app/api/rounds/sessions/[sessionId]/event/route"

const actor = { uid: "user-a", userId: "user-a", roleLevel: 1 }
const basePayload = { roundId: "round-1", checkpointId: "cp-1", eventType: "checkpoint_match", capturedAt: "2026-11-02T10:00:00.000Z", idempotencyKey: "event-key-1" }

function request(body = basePayload) {
  return new Request("http://localhost/api/rounds/sessions/session-1/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
}

function duplicateAdmin(existing: Record<string, unknown> | null) {
  const insert = vi.fn(async () => ({ error: { code: "23505", message: "duplicate key value" } }))
  const events = {
    insert,
    select: vi.fn(() => {
      const query = { eq: vi.fn() } as { eq: ReturnType<typeof vi.fn>; maybeSingle?: () => Promise<unknown> }
      query.eq.mockReturnValue(query)
      query.maybeSingle = async () => ({ data: existing, error: null })
      return query
    }),
  }
  return { from: vi.fn((table: string) => table === "round_checkpoint_events" ? events : { update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })) }), insert }
}

describe("/api/rounds/sessions/[sessionId]/event idempotency", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getAuthorizedRoundSessionMock.mockResolvedValue({ session: { id: "session-1", round_id: "round-1", status: "in_progress" }, status: 200 })
  })

  it("returns the original event after a unique-key retry without a second insert", async () => {
    const admin = duplicateAdmin({ session_id: "session-1", round_id: "round-1", checkpoint_id: "cp-1", event_type: "checkpoint_match", captured_at: basePayload.capturedAt })
    getAuthenticatedActorMock.mockResolvedValue({ admin, actor, status: 200 })
    const response = await POST(request(), { params: Promise.resolve({ sessionId: "session-1" }) })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ ok: true, idempotent: true })
    expect(admin.insert).toHaveBeenCalledTimes(1)
  })

  it("rejects a reused key whose logical payload differs", async () => {
    const admin = duplicateAdmin({ session_id: "session-1", round_id: "round-1", checkpoint_id: "cp-1", event_type: "checkpoint_unmatched", captured_at: basePayload.capturedAt })
    getAuthenticatedActorMock.mockResolvedValue({ admin, actor, status: 200 })
    const response = await POST(request(), { params: Promise.resolve({ sessionId: "session-1" }) })
    expect(response.status).toBe(409)
  })

  it("does not reuse an event when authorization belongs to another user", async () => {
    getAuthenticatedActorMock.mockResolvedValue({ admin: duplicateAdmin(null), actor: { ...actor, uid: "user-b" }, status: 200 })
    getAuthorizedRoundSessionMock.mockResolvedValue({ session: null, error: "No autorizado.", status: 403 })
    const response = await POST(request(), { params: Promise.resolve({ sessionId: "session-1" }) })
    expect(response.status).toBe(403)
  })
})
