"use client"

import Link from "next/link"
import { useState } from "react"
import { AlertTriangle, Route, ClipboardCheck, Shield, Plus, X } from "lucide-react"
import { usePathname } from "next/navigation"
import { useUser } from "@/supabase"

const primaryQuickLinks = [
  { href: "/station", label: "Puesto activo", icon: Shield, minRoleLevel: 1, maxRoleLevel: 1 },
  { href: "/rounds", label: "Inicio ronda", icon: Route, minRoleLevel: 1 },
  { href: "/incidents/report", label: "Novedad rapida", icon: AlertTriangle, minRoleLevel: 1, maxRoleLevel: 1 },
  { href: "/supervision", label: "Supervision", icon: ClipboardCheck, minRoleLevel: 2 },
]

export function QuickActionsFab() {
  const [isOpen, setIsOpen] = useState(false)
  const pathname = usePathname()
  const { user } = useUser()
  const roleLevel = Number(user?.roleLevel ?? 1)
  const hideOnOperationalForms =
    pathname.startsWith("/station") ||
    pathname.startsWith("/rounds") ||
    pathname.startsWith("/supervision") ||
    pathname.startsWith("/incidents/report")

  if (hideOnOperationalForms) return null

  const visibleLinks = primaryQuickLinks.filter((item) => {
    if (roleLevel < item.minRoleLevel) return false
    if (typeof item.maxRoleLevel === "number" && roleLevel > item.maxRoleLevel) return false
    return true
  })

  if (visibleLinks.length === 0) return null

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-2">
      {isOpen ? (
        <div className="flex flex-col items-end gap-2 rounded-2xl border border-white/10 bg-[#0d0d0d]/95 p-2 shadow-2xl backdrop-blur-xl">
          {visibleLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setIsOpen(false)}
              className="flex w-full min-w-44 items-center justify-end gap-2 rounded-xl bg-white/[0.045] px-4 py-3 text-[11px] font-black uppercase tracking-wide text-white transition-colors hover:bg-primary hover:text-black"
            >
              <item.icon className="size-4" />
              {item.label}
            </Link>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        className="flex h-12 items-center gap-2 rounded-full bg-primary px-4 font-black uppercase tracking-wide text-black shadow-[0_12px_35px_rgba(245,158,11,0.28)] transition-transform hover:scale-105"
        aria-expanded={isOpen}
        aria-label={isOpen ? "Cerrar acciones rápidas" : "Abrir acciones rápidas"}
      >
        {isOpen ? <X className="size-5" /> : <Plus className="size-5" />}
        <span className="hidden text-[10px] sm:inline">Acciones</span>
      </button>
    </div>
  )
}
