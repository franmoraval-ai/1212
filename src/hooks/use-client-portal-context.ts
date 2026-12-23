"use client"

import { useCallback, useState } from "react"
import { fetchInternalApi } from "@/lib/internal-api"
import { useSharedRefreshLoop } from "@/hooks/use-shared-poll"
import { useSupabase, useUser } from "@/supabase"
import { isClientPortalMode } from "@/lib/access-control"

export type ClientPortalContext = {
  warnings?: string[]
  generatedAt: string
  windowDays: number
  dateRange: { from: string; to: string }
  operation: { name: string; posts: string[] }
  summary: {
    supervisions: number
    rounds: number
    roundCompliance: number
    completedShifts: number
    openShifts: number
    coveredPosts: number
    totalPosts: number
    workedHours: number
  }
  supervisions: Array<{
    id: string
    occurredAt: string | null
    postName: string
    officerName: string
    status: string
    type: string
    observations: string
  }>
  rounds: Array<{
    id: string
    occurredAt: string | null
    endedAt: string | null
    roundName: string
    postName: string
    officerName: string
    status: string
    checkpointsTotal: number
    checkpointsCompleted: number
  }>
  attendance: Array<{
    id: string
    postName: string
    officerName: string
    checkInAt: string | null
    checkOutAt: string | null
    workedMinutes: number
  }>
  postCoverage: Array<{
    postName: string
    officerName: string
    checkInAt: string | null
    status: "EN_TURNO" | "SIN_OFICIAL"
  }>
}

export function useClientPortalContext(query: string) {
  const { supabase } = useSupabase()
  const { user } = useUser()
  const [data, setData] = useState<ClientPortalContext | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const enabled = Boolean(user && isClientPortalMode(user.customPermissions))

  const reload = useCallback(async (withLoading = false) => {
    if (!enabled) return
    if (withLoading) setIsLoading(true)
    try {
      const response = await fetchInternalApi(supabase, `/api/client-portal/context?${query}`, { method: "GET" })
      const body = (await response.json().catch(() => ({}))) as ClientPortalContext & { error?: string }
      if (!response.ok) throw new Error(String(body.error ?? "No se pudo cargar el portal de clientes."))
      setData(body)
      setError(null)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError : new Error("No se pudo cargar el portal de clientes."))
    } finally {
      if (withLoading) setIsLoading(false)
    }
  }, [enabled, query, supabase])

  useSharedRefreshLoop({ enabled, intervalMs: 180000, reload })

  return { data, isLoading, error, reload }
}