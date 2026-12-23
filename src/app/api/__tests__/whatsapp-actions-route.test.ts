import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAuthenticatedActorMock } = vi.hoisted(() => ({
  getAuthenticatedActorMock: vi.fn(),
}))

vi.mock("@/lib/server-auth", () => ({
  getAuthenticatedActor: getAuthenticatedActorMock,
  isDirector: (actor: { roleLevel?: number }) => Number(actor.roleLevel ?? 0) >= 4,
}))

import { GET } from "@/app/api/whatsapp-actions/route"

function createQuery(data: unknown[]) {
  const state = { eq: [] as Array<[string, unknown]>, in: [] as Array<[string, unknown[]]> }
  const builder = {
    select() {
      return builder
    },
    eq(column: string, value: unknown) {
      state.eq.push([column, value])
      return builder
    },
    in(column: string, values: unknown[]) {
      state.in.push([column, values])
      return builder
    },
    order() {
      return builder
    },
    limit() {
      return builder
    },
    then(resolve: (result: { data: unknown[]; error: null }) => unknown) {
      return Promise.resolve({ data, error: null }).then(resolve)
    },
  }
  return { builder, state }
}

describe("/api/whatsapp-actions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("keeps actions visible when delivery advances beyond sent", async () => {
    const entityId = "123e4567-e89b-12d3-a456-426614174000"
    const deliveries = createQuery([{ context: `incident:new:${entityId}` }])
    const actions = createQuery([{
      id: "action-1",
      entity_id: entityId,
      user_id: "user-1",
      action: "assume",
      status: "processed",
      error: null,
      created_at: "2026-11-02T18:00:00.000Z",
      processed_at: "2026-11-02T18:01:00.000Z",
    }])
    const users = createQuery([{
      id: "user-1",
      first_name: "L2",
      email: "l2@example.test",
      role_level: 2,
    }])
    const queries = {
      whatsapp_outbound_messages: deliveries,
      whatsapp_inbound_actions: actions,
      users,
    }

    getAuthenticatedActorMock.mockResolvedValue({
      admin: { from: (table: keyof typeof queries) => queries[table].builder },
      actor: { userId: "user-1", roleLevel: 2 },
      error: null,
      status: 200,
    })

    const response = await GET(new Request("http://localhost/api/whatsapp-actions?area=incidents"))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(deliveries.state.in).toContainEqual(["status", ["sent", "delivered", "read"]])
    expect(body.actions).toHaveLength(1)
    expect(body.actions[0]).toMatchObject({ entityId, userName: "L2" })
  })
})
