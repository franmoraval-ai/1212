"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { fetchInternalApi } from "@/lib/internal-api"
import type { OfflineMutation } from "@/lib/offline-mutations"
import { useSupabase, useUser } from "@/supabase"
import { useSharedRefreshLoop } from "./use-shared-poll"
import { getSupervisionReportId, mergeSupervisionReports, normalizeSupervisionRow } from "./supervision-context-helpers"
import { useQueuedOfflineTableRows } from "./use-queued-offline-table-rows"

type OperationCatalogRow = {
  id?: string
  operationName?: string
  clientName?: string
  isActive?: boolean
}

type WeaponCatalogRow = {
  model?: string
  serial?: string
}

export type SupervisionOfficerDirectoryRow = {
  id: string
  linkedUserId?: string | null
  name: string
  personnelCode?: string
  idNumber?: string
  phone?: string
  source?: "AUTH_USER" | "PREREGISTRO" | string
  assigned?: string
  operationCatalogIds?: string[]
}

type SupervisionContextResponse = {
  reports?: Record<string, unknown>[]
  operationCatalog?: OperationCatalogRow[]
  weaponsCatalog?: WeaponCatalogRow[]
  officerDirectory?: SupervisionOfficerDirectoryRow[]
  hasMoreReports?: boolean
  nextReportsCursor?: { createdAt: string; id: string } | null
  error?: string
}

const CACHE_KEY_PREFIX = "ho_supervision_context_cache_v4"
const SUPERVISION_REPORTS_LIMIT = 100

type SupervisionCache = {
  operationCatalog: OperationCatalogRow[]
  weaponsCatalog: WeaponCatalogRow[]
  officerDirectory: SupervisionOfficerDirectoryRow[]
}

function getCacheKey(userId: string) {
  return `${CACHE_KEY_PREFIX}:${encodeURIComponent(userId)}`
}

function readCache(userId: string): SupervisionCache | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(getCacheKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SupervisionCache>
    if (!Array.isArray(parsed.operationCatalog)) return null
    return {
      operationCatalog: parsed.operationCatalog,
      weaponsCatalog: Array.isArray(parsed.weaponsCatalog) ? parsed.weaponsCatalog : [],
      officerDirectory: Array.isArray(parsed.officerDirectory) ? parsed.officerDirectory : [],
    }
  } catch { return null }
}

function writeCache(userId: string, catalog: OperationCatalogRow[], weapons: WeaponCatalogRow[], officers: SupervisionOfficerDirectoryRow[]) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(getCacheKey(userId), JSON.stringify({ operationCatalog: catalog, weaponsCatalog: weapons, officerDirectory: officers }))
  } catch { /* ignore */ }
}

const EMPTY_STATE = {
  reports: [] as Record<string, unknown>[],
  operationCatalog: [] as OperationCatalogRow[],
  weaponsCatalog: [] as WeaponCatalogRow[],
  officerDirectory: [] as SupervisionOfficerDirectoryRow[],
}

export function useSupervisionContext() {
  const { supabase } = useSupabase()
  const { user } = useUser()
  const [data, setData] = useState(EMPTY_STATE)
  const [optimisticReports, setOptimisticReports] = useState<Record<string, unknown>[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [reportsLoading, setReportsLoading] = useState(false)
  const [loadingMoreReports, setLoadingMoreReports] = useState(false)
  const [hasMoreReports, setHasMoreReports] = useState(false)
  const [nextReportsCursor, setNextReportsCursor] = useState<SupervisionContextResponse["nextReportsCursor"]>(null)
  const [error, setError] = useState<Error | null>(null)
  const hasCachedRef = useRef(false)
  const userId = String(user?.uid ?? "").trim()

  const mapQueuedReports = useCallback(
    (items: Array<OfflineMutation & { payload: Record<string, unknown> | Record<string, unknown>[] | undefined }>) => items
      .filter((item) => item.action === "insert" && !!item.payload && !Array.isArray(item.payload))
      .map((item) => ({
        ...normalizeSupervisionRow(item.payload as Record<string, unknown>),
        isPendingSync: true,
        pendingSyncAttempts: item.attempts,
        pendingSyncError: item.lastError ?? null,
      })),
    []
  )

  const queuedReports = useQueuedOfflineTableRows<Record<string, unknown>, Record<string, unknown>>({
    table: "supervisions",
    refreshIntervalMs: 10000,
    mapRows: mapQueuedReports,
  })

  const reports = useMemo(
    () => mergeSupervisionReports(data.reports, optimisticReports, queuedReports),
    [data.reports, optimisticReports, queuedReports]
  )

  // Hydrate catalogs from cache on mount
  useEffect(() => {
    hasCachedRef.current = false
    setData(EMPTY_STATE)
    setOptimisticReports([])
    setError(null)
    setHasMoreReports(false)
    setNextReportsCursor(null)
    if (!userId) return
    const cached = readCache(userId)
    if (cached) {
      setData((prev) => ({
        ...prev,
        operationCatalog: cached.operationCatalog,
        weaponsCatalog: cached.weaponsCatalog,
        officerDirectory: cached.officerDirectory,
      }))
      hasCachedRef.current = true
    }
  }, [userId])

  const reload = useCallback(async (withLoading = false) => {
    if (!user) {
      setData(EMPTY_STATE)
      setOptimisticReports([])
      setError(null)
      setIsLoading(false)
      return
    }

    if (withLoading && !hasCachedRef.current) setIsLoading(true)
    if (withLoading) setReportsLoading(true)
    setError(null)

    try {
      const catalogRequest = fetchInternalApi(
        supabase,
        "/api/supervision/context?includeReports=0&includeOperationCatalog=1&includeWeaponsCatalog=1&includeOfficerDirectory=1",
        { method: "GET", cache: "no-store" },
        { refreshIfMissingToken: false, retryOnUnauthorized: false }
      )
      const reportsRequest = fetchInternalApi(
        supabase,
        `/api/supervision/context?includeReports=1&includeOperationCatalog=0&includeWeaponsCatalog=0&reportsLimit=${SUPERVISION_REPORTS_LIMIT}`,
        { method: "GET", cache: "no-store" },
        { refreshIfMissingToken: false, retryOnUnauthorized: false }
      ).then(
        (reportsResponse) => ({ reportsResponse, requestError: null as unknown }),
        (requestError: unknown) => ({ reportsResponse: null, requestError })
      )

      const response = await catalogRequest
      const body = (await response.json().catch(() => ({}))) as SupervisionContextResponse

      if (!response.ok) {
        if (!hasCachedRef.current) setData(EMPTY_STATE)
        setError(new Error(String(body.error ?? "No se pudo cargar supervisión.")))
        return
      }

      const freshCatalog = Array.isArray(body.operationCatalog) ? body.operationCatalog : []
      const freshWeapons = Array.isArray(body.weaponsCatalog) ? body.weaponsCatalog : []
      const freshOfficers = Array.isArray(body.officerDirectory) ? body.officerDirectory : []

      setData((prev) => ({
        ...prev,
        operationCatalog: freshCatalog,
        weaponsCatalog: freshWeapons,
        officerDirectory: freshOfficers,
      }))
      hasCachedRef.current = true
      writeCache(userId, freshCatalog, freshWeapons, freshOfficers)
      setIsLoading(false)

      const { reportsResponse, requestError } = await reportsRequest
      if (requestError || !reportsResponse) {
        setError(new Error("No se pudieron cargar las supervisiones."))
        return
      }
      const reportsBody = (await reportsResponse.json().catch(() => ({}))) as SupervisionContextResponse
      if (!reportsResponse.ok) {
        setError(new Error(String(reportsBody.error ?? "No se pudieron cargar las supervisiones.")))
        return
      }

      const freshReports = Array.isArray(reportsBody.reports) ? reportsBody.reports : []
      setHasMoreReports(reportsBody.hasMoreReports === true)
      setNextReportsCursor(reportsBody.nextReportsCursor ?? null)

      setData((prev) => ({
        ...prev,
        reports: freshReports,
      }))
      setOptimisticReports((prev) => {
        const freshIds = new Set(freshReports.map((row) => getSupervisionReportId(row)).filter(Boolean))
        return prev.filter((row) => {
          const id = getSupervisionReportId(row)
          return !id || !freshIds.has(id)
        })
      })
    } catch {
      // Network error — keep cached data if available
      if (!hasCachedRef.current) {
        setData(EMPTY_STATE)
        setError(new Error("No se pudo cargar supervisión."))
      }
    } finally {
      setReportsLoading(false)
    }
  }, [supabase, user, userId])

  const loadMoreReports = useCallback(async () => {
    if (!user || !hasMoreReports || !nextReportsCursor || loadingMoreReports) return
    setLoadingMoreReports(true)
    try {
      const params = new URLSearchParams({
        includeReports: "1",
        includeOperationCatalog: "0",
        includeWeaponsCatalog: "0",
        reportsLimit: String(SUPERVISION_REPORTS_LIMIT),
        cursorCreatedAt: nextReportsCursor.createdAt,
        cursorId: nextReportsCursor.id,
      })
      const response = await fetchInternalApi(
        supabase,
        `/api/supervision/context?${params.toString()}`,
        { method: "GET", cache: "no-store" },
        { refreshIfMissingToken: false, retryOnUnauthorized: false }
      )
      const body = (await response.json().catch(() => ({}))) as SupervisionContextResponse
      if (!response.ok) {
        setError(new Error(String(body.error ?? "No se pudieron cargar más supervisiones.")))
        return
      }
      const page = Array.isArray(body.reports) ? body.reports : []
      setData((prev) => ({
        ...prev,
        reports: mergeSupervisionReports([...prev.reports, ...page], [], []),
      }))
      setHasMoreReports(body.hasMoreReports === true)
      setNextReportsCursor(body.nextReportsCursor ?? null)
    } catch {
      setError(new Error("No se pudieron cargar más supervisiones."))
    } finally {
      setLoadingMoreReports(false)
    }
  }, [hasMoreReports, loadingMoreReports, nextReportsCursor, supabase, user])

  useEffect(() => {
    if (!user) {
      setData(EMPTY_STATE)
      setOptimisticReports([])
      setError(null)
      setIsLoading(false)
    }
  }, [reload, user])

  useSharedRefreshLoop({ enabled: Boolean(user), intervalMs: 180000, reload })

  const addOptimisticReport = useCallback((report: Record<string, unknown>) => {
    const normalized = normalizeSupervisionRow(report)
    const id = getSupervisionReportId(normalized)
    if (!id) return

    setOptimisticReports((prev) => mergeSupervisionReports([], [normalized], prev))
  }, [])

  return {
    reports,
    operationCatalog: data.operationCatalog,
    weaponsCatalog: data.weaponsCatalog,
    officerDirectory: data.officerDirectory,
    isLoading,
    reportsLoading,
    loadingMoreReports,
    hasMoreReports,
    error,
    reload,
    loadMoreReports,
    addOptimisticReport,
  }
}
