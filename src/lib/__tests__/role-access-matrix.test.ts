import { describe, expect, it } from "vitest"
import {
  canAccessRouteByPermission,
  canClientPortalAccessApiPath,
  isClientPortalMode,
  isRestrictedMode,
} from "@/lib/access-control"
import { getDefaultDashboardRoute } from "@/lib/default-dashboard-route"

const cases = [
  {
    level: 1,
    permissions: ["restricted_access", "rounds_access"],
    expectedRoute: "/rounds",
    allowed: ["/rounds"],
    denied: ["/personnel", "/operations", "/data-center", "/client-portal"],
  },
  {
    level: 2,
    permissions: ["restricted_access", "rounds_access", "supervision_grouped_view"],
    expectedRoute: "/rounds",
    allowed: ["/rounds", "/supervision-findings", "/supervision-agrupada"],
    denied: ["/personnel", "/operations", "/data-center", "/client-portal"],
  },
  {
    level: 3,
    permissions: ["restricted_access", "operation_catalog_manage", "supervision_grouped_view"],
    expectedRoute: "/operations",
    allowed: ["/operations", "/supervision-findings", "/supervision-agrupada"],
    denied: ["/personnel", "/rounds", "/data-center", "/client-portal"],
  },
  {
    level: 4,
    permissions: ["restricted_access", "personnel_view", "operation_catalog_manage", "data_ops_manage"],
    expectedRoute: "/operations",
    allowed: ["/personnel", "/operations", "/data-center"],
    denied: ["/rounds", "/supervision-findings", "/client-portal"],
  },
] as const

describe("restricted role access matrix", () => {
  for (const testCase of cases) {
    it(`enforces the L${testCase.level} restricted route surface`, () => {
      const actor = { roleLevel: testCase.level, customPermissions: [...testCase.permissions] }
      expect(isRestrictedMode(actor.customPermissions)).toBe(true)
      expect(isClientPortalMode(actor.customPermissions)).toBe(false)
      expect(getDefaultDashboardRoute(actor)).toBe(testCase.expectedRoute)

      for (const route of testCase.allowed) {
        expect(canAccessRouteByPermission(route, actor.customPermissions), route).toBe(true)
      }
      for (const route of testCase.denied) {
        expect(canAccessRouteByPermission(route, actor.customPermissions), route).toBe(false)
      }
    })
  }

  it("keeps client accounts isolated from internal APIs and routes", () => {
    const permissions = ["restricted_access", "client_portal_access"]
    expect(canAccessRouteByPermission("/client-portal", permissions)).toBe(true)
    expect(canAccessRouteByPermission("/rounds", permissions)).toBe(false)
    expect(canClientPortalAccessApiPath("/api/client-portal/context")).toBe(true)
    expect(canClientPortalAccessApiPath("/api/auth/profile")).toBe(true)
    expect(canClientPortalAccessApiPath("/api/personnel/presence")).toBe(true)
    expect(canClientPortalAccessApiPath("/api/rounds")).toBe(false)
    expect(canClientPortalAccessApiPath("/api/personnel/users")).toBe(false)
  })
})
