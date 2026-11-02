import { describe, expect, it } from "vitest"
import { canAccessRouteByPermission } from "@/lib/access-control"
import { getDefaultDashboardRoute } from "@/lib/default-dashboard-route"

const clientPermissions = ["restricted_access", "client_portal_access"]

describe("client portal access", () => {
  it("routes external clients to their dedicated portal", () => {
    expect(getDefaultDashboardRoute({ roleLevel: 1, customPermissions: clientPermissions })).toBe("/client-portal")
  })

  it("does not grant internal dashboard routes", () => {
    expect(canAccessRouteByPermission("/client-portal", clientPermissions)).toBe(true)
    expect(canAccessRouteByPermission("/overview", clientPermissions)).toBe(false)
    expect(canAccessRouteByPermission("/rounds", clientPermissions)).toBe(false)
    expect(canAccessRouteByPermission("/personnel", clientPermissions)).toBe(false)
  })
})