
"use client"

import { useMemo, useState } from "react"
import {
  LayoutDashboard,
  Route,
  ShieldAlert,
  ClipboardCheck,
  Briefcase,
  LogOut,
  Users,
  ListChecks,
  Shield,
  Zap,
  UserPlus,
  Building2,
  DatabaseZap,
  BookText,
  ChevronDown,
} from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useSupabase, useUser } from "@/supabase"
import { moduleFlags } from "@/lib/module-flags"
import { hasPermission, isRestrictedMode, type CustomPermission } from "@/lib/access-control"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar"

const navItems = [
  { icon: LayoutDashboard, label: "Panel del Dia", href: "/overview", minLevel: 1, enabled: moduleFlags.overview },
  { icon: UserPlus, label: "Bitacora de Visitas", href: "/visitors", minLevel: 1, enabled: moduleFlags.visitors },
  { icon: Route, label: "Rutas de Ronda", href: "/map", minLevel: 1, enabled: moduleFlags.map },
  { icon: Shield, label: "Puesto Activo", href: "/station", minLevel: 1, allowedLevels: [1], enabled: true },
  { icon: ListChecks, label: "Boleta de Ronda", href: "/rounds", minLevel: 1, enabled: moduleFlags.rounds, requiredPermission: "rounds_access" as CustomPermission },
  { icon: ClipboardCheck, label: "Revision en Sitio", href: "/supervision", minLevel: 2, enabled: moduleFlags.supervision },
  { icon: ShieldAlert, label: "Hallazgos de Supervision", href: "/supervision-findings", minLevel: 2, enabled: moduleFlags.supervisionFindings, requiredPermission: "supervision_grouped_view" as CustomPermission },
  { icon: ListChecks, label: "Resumen de Revisiones", href: "/supervision-agrupada", minLevel: 2, enabled: moduleFlags.supervisionGrouped, requiredPermission: "supervision_grouped_view" as CustomPermission },
  { icon: ShieldAlert, label: "Reporte de Incidentes", href: "/incidents", minLevel: 1, enabled: moduleFlags.incidents },
  { icon: ClipboardCheck, label: "Novedades Internas", href: "/internal-notes", minLevel: 1, enabled: moduleFlags.internalNotes },
  { icon: BookText, label: "Libro de Turno", href: "/shift-book", minLevel: 1, enabled: true },
  { icon: Zap, label: "Control Rapido de Armas", href: "/weapon-control", minLevel: 2, allowedLevels: [2], enabled: moduleFlags.weaponControl },
  { icon: Building2, label: "Puestos", href: "/operations", minLevel: 3, enabled: moduleFlags.operations, requiredPermission: "operation_catalog_manage" as CustomPermission },
  { icon: Zap, label: "Armas y Equipo", href: "/weapons", minLevel: 2, enabled: moduleFlags.weapons },
  { icon: Briefcase, label: "Auditoria de Cuenta", href: "/auditoria-gerencial", minLevel: 3, enabled: moduleFlags.managementAudit },
  { icon: Users, label: "Equipo de Guardas", href: "/personnel", minLevel: 4, enabled: moduleFlags.personnel, requiredPermission: "personnel_view" as CustomPermission },
  { icon: DatabaseZap, label: "Centro de Datos", href: "/data-center", minLevel: 4, enabled: moduleFlags.dataCenter, requiredPermission: "data_ops_manage" as CustomPermission },
]

const navGroups = [
  { id: "overview", label: "Vista general", hrefs: ["/overview", "/map"] },
  { id: "operations", label: "Operación", hrefs: ["/station", "/visitors", "/rounds", "/incidents", "/internal-notes", "/shift-book", "/weapon-control"] },
  { id: "supervision", label: "Supervisión", hrefs: ["/supervision", "/supervision-findings", "/supervision-agrupada"] },
  { id: "management", label: "Gestión", hrefs: ["/operations", "/weapons", "/auditoria-gerencial", "/personnel", "/data-center"] },
] as const

export function AppSidebar() {
  const router = useRouter()
  const pathname = usePathname()
  const { supabase } = useSupabase()
  const { user } = useUser()
  const currentLevel = user?.roleLevel ?? 1
  const restricted = isRestrictedMode(user?.customPermissions)
  const allowedNavItems = navItems.filter((item) => {
    if (!item.enabled) return false
    if (!restricted) {
      if (item.allowedLevels && !item.allowedLevels.includes(currentLevel)) return false
      return currentLevel >= item.minLevel
    }
    if (!item.requiredPermission) return false
    return hasPermission(user?.customPermissions, item.requiredPermission)
  })

  const visibleNavItems = allowedNavItems.map((item) => {
    if (item.href === "/map" && currentLevel <= 1) {
      return { ...item, label: "Puntos de Reaccion" }
    }
    if (item.href === "/overview" && currentLevel >= 3) {
      return { ...item, label: "Panel General" }
    }
    return item
  })
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const groupedItems = useMemo(() => navGroups.map((group) => ({
    ...group,
    items: group.hrefs.flatMap((href) => visibleNavItems.filter((item) => item.href === href)),
  })).filter((group) => group.items.length > 0), [visibleNavItems])

  const handleSignOut = async () => {
    router.replace("/logout")
  }

  return (
    <Sidebar variant="sidebar" collapsible="icon" className="border-r border-white/5 bg-[#0a0a0a]">
      <SidebarHeader className="py-8 px-6">
        <div className="flex items-center gap-4">
          <Image
            src="/brand-logo.png"
            alt="Los Halcones del Oriente"
            width={44}
            height={44}
            className="size-11 shrink-0 rounded border border-amber-300/40 object-cover shadow-lg"
          />
          <div className="flex flex-col group-data-[collapsible=icon]:hidden overflow-hidden">
            <span className="font-bold text-base tracking-tight text-white uppercase truncate">
              LOS HALCONES
            </span>
            <div className="flex items-center gap-1 mt-0.5">
              <span className="text-[8px] font-bold text-blue-400 uppercase tracking-widest">
                NIVEL {currentLevel}
              </span>
            </div>
          </div>
        </div>
      </SidebarHeader>
      <SidebarSeparator className="opacity-5 mx-6" />
      <SidebarContent className="px-3 pt-4">
        {groupedItems.map((group) => {
          const containsActiveRoute = group.items.some((item) => pathname === item.href)
          const isCollapsed = !containsActiveRoute && collapsedGroups.includes(group.id)
          return (
            <SidebarGroup key={group.id} className="p-0 pb-2">
              <SidebarGroupLabel asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-3 py-2 text-[9px] font-black uppercase tracking-[0.18em] text-white/35 hover:text-white/60"
                  onClick={() => setCollapsedGroups((current) =>
                    current.includes(group.id)
                      ? current.filter((id) => id !== group.id)
                      : [...current, group.id]
                  )}
                  aria-expanded={!isCollapsed}
                >
                  <span className="group-data-[collapsible=icon]:hidden">{group.label}</span>
                  <ChevronDown className={`size-3 transition-transform group-data-[collapsible=icon]:hidden ${isCollapsed ? "-rotate-90" : ""}`} />
                </button>
              </SidebarGroupLabel>
              {!isCollapsed ? (
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items.map((item) => {
                      const isActive = pathname === item.href
                      return (
                        <SidebarMenuItem key={item.label}>
                          <SidebarMenuButton
                            asChild
                            isActive={isActive}
                            tooltip={item.label}
                            className={`mb-0.5 h-10 rounded-md transition-all duration-200 ${
                              isActive
                                ? "border border-primary/15 bg-primary/10 text-primary"
                                : "text-muted-foreground hover:bg-white/[0.04] hover:text-white"
                            }`}
                          >
                            <Link href={item.href} className="flex items-center gap-3">
                              <item.icon className={`size-4 ${isActive ? "text-primary" : "text-muted-foreground/60"}`} />
                              <span className="text-xs font-semibold group-data-[collapsible=icon]:hidden">
                                {item.label}
                              </span>
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      )
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              ) : null}
            </SidebarGroup>
          )
        })}
      </SidebarContent>
      <SidebarFooter className="p-6">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={handleSignOut}
              className="text-muted-foreground/40 hover:text-white transition-colors group h-10"
            >
              <LogOut className="w-4 h-4" />
              <span className="font-bold uppercase text-[9px] tracking-widest group-data-[collapsible=icon]:hidden">
                Cerrar Sesión
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}
