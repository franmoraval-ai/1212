export type CustomPermission =
  | "restricted_access"
  | "personnel_view"
  | "personnel_create"
  | "supervision_grouped_view"
  | "rounds_access"
  | "data_ops_manage"
  | "operation_catalog_manage"
  | "client_portal_access"

const ROUTE_PERMISSION_RULES: Array<{ prefix: string; permission: CustomPermission }> = [
  { prefix: "/client-portal", permission: "client_portal_access" },
  { prefix: "/personnel", permission: "personnel_view" },
  { prefix: "/supervision-findings", permission: "supervision_grouped_view" },
  { prefix: "/supervision-agrupada", permission: "supervision_grouped_view" },
  { prefix: "/rounds", permission: "rounds_access" },
  { prefix: "/operations", permission: "operation_catalog_manage" },
  { prefix: "/data-center", permission: "data_ops_manage" },
]

export function normalizePermissions(value: unknown): CustomPermission[] {
  if (!Array.isArray(value)) return []
  const normalized = value
    .map((item) => String(item ?? "").trim())
    .filter(Boolean) as CustomPermission[]
  return Array.from(new Set(normalized))
}

export function hasPermission(permissionList: unknown, permission: CustomPermission): boolean {
  return normalizePermissions(permissionList).includes(permission)
}

export function isRestrictedMode(permissionList: unknown): boolean {
  return hasPermission(permissionList, "restricted_access")
}

export function isClientPortalMode(permissionList: unknown): boolean {
  return hasPermission(permissionList, "client_portal_access")
}

export function canClientPortalAccessApiPath(pathname: string): boolean {
  return pathname.startsWith("/api/client-portal")
    || pathname === "/api/auth/profile"
    || pathname.startsWith("/api/personnel/presence")
}

export function canAccessRouteByPermission(pathname: string, permissionList: unknown): boolean {
  const match = ROUTE_PERMISSION_RULES.find((item) => pathname.startsWith(item.prefix))
  if (!match) return false
  return hasPermission(permissionList, match.permission)
}
