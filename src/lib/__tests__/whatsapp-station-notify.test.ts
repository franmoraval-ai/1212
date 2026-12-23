import { beforeEach, describe, expect, it, vi } from "vitest"

const { enqueueWhatsappMessageForUserIdMock } = vi.hoisted(() => ({
  enqueueWhatsappMessageForUserIdMock: vi.fn(),
}))

vi.mock("@/lib/whatsapp-outbound", () => ({
  enqueueWhatsappMessageForUserId: (...args: unknown[]) => enqueueWhatsappMessageForUserIdMock(...args),
}))

import { notifyStationManagers } from "@/lib/whatsapp-station-notify"

function queryResult(data: unknown[]) {
  const chain: Record<string, unknown> = {}
  for (const method of ["select", "ilike", "eq", "limit"]) {
    chain[method] = vi.fn(() => chain)
  }
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve)
  return chain
}

describe("notifyStationManagers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    enqueueWhatsappMessageForUserIdMock.mockResolvedValue({ queued: true })
  })

  it("uses active station L2/L3 authorizations and always includes L4", async () => {
    const queries = {
      operation_catalog: queryResult([{ id: "account-1" }]),
      l2_account_manager_assignments: queryResult([]),
      station_officer_authorizations: queryResult([
        { officer_user_id: "l2-1", valid_from: null, valid_to: null, officer: { role_level: 2, status: "Activo" } },
        { officer_user_id: "l3-1", valid_from: null, valid_to: null, officer: { role_level: 3, status: "Activo" } },
        { officer_user_id: "inactive-l2", valid_from: null, valid_to: null, officer: { role_level: 2, status: "Inactivo" } },
      ]),
      users: queryResult([{ id: "l4-1" }]),
    }
    const admin = {
      from: vi.fn((table: keyof typeof queries) => queries[table]),
    }

    const result = await notifyStationManagers(admin as never, {
      operationName: "BCR",
      postName: "PROPIEDAD SABANA",
      message: "Prueba",
      context: "internal-note:new",
    })

    expect(result).toEqual({ notified: 3 })
    expect(enqueueWhatsappMessageForUserIdMock).toHaveBeenCalledTimes(3)
    expect(enqueueWhatsappMessageForUserIdMock).toHaveBeenCalledWith(admin, "l2-1", "Prueba", "internal-note:new")
    expect(enqueueWhatsappMessageForUserIdMock).toHaveBeenCalledWith(admin, "l3-1", "Prueba", "internal-note:new")
    expect(enqueueWhatsappMessageForUserIdMock).toHaveBeenCalledWith(admin, "l4-1", "Prueba", "internal-note:new")
  })
})