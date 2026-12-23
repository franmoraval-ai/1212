"use client"

import { useEffect, useState } from "react"
import { CheckCheck, Clock3, MessageCircle, UserCheck, XCircle } from "lucide-react"
import { usePathname } from "next/navigation"
import { fetchInternalApi } from "@/lib/internal-api"
import { useSupabase, useUser } from "@/supabase"

type WhatsappAction = {
  id: string
  entityId: string
  action: string
  status: string
  error: string
  userName: string
  roleLevel: number | null
  createdAt: string | null
  processedAt: string | null
}

const AREA_BY_PATH: Record<string, { area: string; title: string }> = {
  "/incidents": { area: "incidents", title: "Respuestas de incidentes" },
  "/internal-notes": { area: "internal-notes", title: "Respuestas de novedades" },
  "/supervision": { area: "supervision", title: "Respuestas de supervisión" },
  "/supervision-findings": { area: "supervision-findings", title: "Respuestas de hallazgos" },
}

function formatDate(value: string | null) {
  if (!value) return "Sin fecha"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "Sin fecha" : date.toLocaleString("es-CR")
}

export function WhatsappActionsPanel() {
  const pathname = usePathname()
  const config = AREA_BY_PATH[pathname]
  const { supabase } = useSupabase()
  const { user } = useUser()
  const [actions, setActions] = useState<WhatsappAction[]>([])
  const [error, setError] = useState("")

  useEffect(() => {
    if (!config || !user || Number(user.roleLevel ?? 0) < 2) {
      return
    }

    let active = true
    const load = async () => {
      try {
        const response = await fetchInternalApi(supabase, `/api/whatsapp-actions?area=${config.area}`, { cache: "no-store" })
        const body = await response.json().catch(() => ({})) as { actions?: WhatsappAction[]; error?: string }
        if (!active) return
        if (!response.ok) {
          setError(body.error ?? "No se pudieron cargar las respuestas.")
          return
        }
        setActions(Array.isArray(body.actions) ? body.actions : [])
        setError("")
      } catch {
        if (active) setError("No se pudieron cargar las respuestas.")
      }
    }

    void load()
    const interval = window.setInterval(load, 60_000)
    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [config, supabase, user])

  if (!config || !user || Number(user.roleLevel ?? 0) < 2) return null

  return (
    <section className="mx-4 mb-6 border border-emerald-400/20 bg-[#07110d] md:mx-6" aria-label={config.title}>
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircle className="h-4 w-4 shrink-0 text-emerald-300" />
          <h2 className="truncate text-xs font-black uppercase text-white">{config.title}</h2>
        </div>
        <span className="text-[10px] font-bold uppercase text-white/45">{actions.length} registradas</span>
      </div>
      <div className="max-h-64 divide-y divide-white/5 overflow-y-auto">
        {error ? <p className="px-4 py-3 text-xs text-red-300">{error}</p> : null}
        {!error && actions.length === 0 ? (
          <p className="px-4 py-4 text-xs text-white/45">Todavía no hay respuestas por botones en esta área.</p>
        ) : null}
        {actions.map((item) => {
          const processed = item.status === "processed"
          const assumed = item.action === "assume"
          const Icon = processed ? (assumed ? UserCheck : CheckCheck) : XCircle
          return (
            <div key={item.id} className="flex items-start gap-3 px-4 py-3">
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${processed ? "text-emerald-300" : "text-red-300"}`} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="font-bold text-white">{item.userName}{item.roleLevel ? ` · L${item.roleLevel}` : ""}</span>
                  <span className={assumed ? "text-amber-200" : "text-emerald-200"}>
                    {assumed ? "Asumió la atención" : "Confirmó recibido"}
                  </span>
                  <span className="text-white/35">#{item.entityId.slice(0, 8)}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-white/45">
                  <Clock3 className="h-3 w-3" />
                  <span>{formatDate(item.processedAt ?? item.createdAt)}</span>
                  {!processed ? <span className="text-red-300">· {item.error || item.status}</span> : null}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}