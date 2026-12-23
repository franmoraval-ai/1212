"use client"

import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { Breadcrumbs } from "@/components/layout/breadcrumbs"
import { HeaderActions } from "@/components/layout/header-actions"
import { QuickActionsFab } from "@/components/layout/quick-actions-fab"
import { StationShiftBadge, StationShiftProvider } from "@/components/layout/station-shift-provider"
import { AiAssistant } from "@/components/ui/ai-assistant"
import { DashboardAuthWrapper } from "@/components/layout/dashboard-auth-wrapper"
import { WhatsappActionsPanel } from "@/components/whatsapp/whatsapp-actions-panel"
import { useUser } from "@/supabase"
import { isClientPortalMode } from "@/lib/access-control"
import Image from "next/image"
import Link from "next/link"
import { ReactNode } from "react"
import { LogOut } from "lucide-react"
import { Button } from "@/components/ui/button"

export function DashboardProviders({ children }: { children: ReactNode }) {
  const { user } = useUser()
  const isClientPortalUser = isClientPortalMode(user?.customPermissions)

  return (
    <DashboardAuthWrapper>
      {isClientPortalUser ? (
        <div className="min-h-screen bg-[#070908] text-white">
          <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-emerald-100/10 bg-[#070908]/95 px-4 backdrop-blur-xl sm:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <Image src="/brand-logo.png" alt="Los Halcones del Oriente" width={36} height={36} className="size-9 rounded border border-emerald-300/25 object-cover" />
              <div className="min-w-0">
                <p className="truncate text-sm font-black uppercase text-white">Los Halcones</p>
                <p className="text-[10px] font-bold uppercase text-emerald-300/75">Portal de clientes</p>
              </div>
            </div>
            <Button asChild variant="ghost" size="sm" className="gap-2 text-white/70 hover:bg-white/5 hover:text-white">
              <Link href="/logout"><LogOut className="size-4" /><span className="hidden sm:inline">Cerrar sesión</span></Link>
            </Button>
          </header>
          <main>{children}</main>
        </div>
      ) : (
      <StationShiftProvider>
        <SidebarProvider defaultOpen={true}>
          <AppSidebar />
          <SidebarInset className="bg-[#030303] overflow-x-hidden">
            <header className="flex h-14 md:h-16 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-white/5 px-4 md:px-6 sticky top-0 bg-[#030303]/90 backdrop-blur-xl z-40">
              <div className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden md:gap-4">
                <SidebarTrigger className="text-white hover:bg-white/10 shrink-0" />
                <div className="hidden min-w-0 md:block">
                  <Breadcrumbs />
                </div>
                <div className="hidden items-center gap-2 md:flex md:gap-3 shrink-0">
                  <Image
                    src="/brand-logo.png"
                    alt="Los Halcones del Oriente"
                    width={32}
                    height={32}
                    className="size-7 md:size-8 rounded border border-amber-300/40 object-cover"
                  />
                  <div className="flex flex-col">
                    <span className="font-black text-xs uppercase text-white italic truncate max-w-[120px] sm:max-w-none">LOS HALCONES</span>
                    <div className="flex items-center">
                      <span className="badge-nivel-4 text-[8px]">NIVEL {user?.roleLevel ?? 1}</span>
                    </div>
                  </div>
                </div>
                <StationShiftBadge />
              </div>
              <div className="shrink-0">
                <HeaderActions />
              </div>
            </header>
            <div className="relative flex-1 overflow-y-auto overflow-x-hidden bg-[#030303]">
              {children}
              <WhatsappActionsPanel />
            </div>
            <QuickActionsFab />
            <AiAssistant />
          </SidebarInset>
        </SidebarProvider>
      </StationShiftProvider>
      )}
    </DashboardAuthWrapper>
  )
}
