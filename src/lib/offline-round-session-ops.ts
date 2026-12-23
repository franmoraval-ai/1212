import type { SupabaseClient } from "@supabase/supabase-js"
import { fetchInternalApi } from "@/lib/internal-api"
import { getOfflineOwnerContext, getVerifiedOfflineOwner, quarantineLegacyOfflineRecords } from "@/lib/offline-owner"

const STORAGE_KEY = "ho_offline_round_session_ops_v1"
const DROPPED_STORAGE_KEY = "ho_offline_round_session_ops_dead_letter_v1"
const SESSION_MAP_KEY = "ho_offline_round_session_map_v1"
export const OFFLINE_ROUND_SESSION_OPS_CHANGED_EVENT = "ho:offline-round-session-ops-changed"
const MAX_RETRY_ATTEMPTS = 8

type RoundSessionOperationKind = "start" | "event" | "finish"

type RoundSessionStartPayload = {
  localSessionId: string
  idempotencyKey?: string
  roundId: string
  roundName?: string
  postName?: string
  attendanceLogId?: string | null
  officerId?: string | null
  officerName?: string
  startedAt: string
  expectedEndAt?: string | null
  checkpointsTotal: number
}

type RoundSessionEventPayload = {
  idempotencyKey?: string
  sessionId: string
  roundId: string
  checkpointId: string
  checkpointName?: string
  eventType: string
  token?: string
  lat?: number
  lng?: number
  accuracy?: number
  distanceToTargetMeters?: number
  insideGeofence?: boolean
  fraudFlag?: string | null
  capturedAt?: string
}

type RoundSessionFinishPayload = {
  sessionId: string
  endedAt: string
  status: string
  checkpointsCompleted: number
  checkpointsTotal: number
  notes?: string | null
  reportId?: string | null
}

type RoundSessionOperationPayload = RoundSessionStartPayload | RoundSessionEventPayload | RoundSessionFinishPayload

type RoundSessionOperation = {
  id: string
  ownerId?: string
  kind: RoundSessionOperationKind
  sessionId: string
  payload: RoundSessionOperationPayload
  createdAt: string
  attempts: number
  lastError?: string
}

export type QueuedOfflineRoundSessionOperation = RoundSessionOperation

export type DroppedRoundSessionOperation = RoundSessionOperation & {
  droppedAt: string
  dropReason: string
}

type QueueRoundSessionResult = {
  ok: boolean
  queued: boolean
  sessionId?: string
  error?: string
}

function isBrowser() {
  return typeof window !== "undefined"
}

function notifyQueueChanged() {
  if (!isBrowser()) return
  window.dispatchEvent(new CustomEvent(OFFLINE_ROUND_SESSION_OPS_CHANGED_EVENT))
}

function readAllQueue() {
  if (!isBrowser()) return [] as RoundSessionOperation[]
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as RoundSessionOperation[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function readQueue(ownerId = getOfflineOwnerContext().userId) {
  const all = readAllQueue()
  const legacy = all.filter((item) => !item.ownerId)
  if (legacy.length && quarantineLegacyOfflineRecords(STORAGE_KEY, legacy)) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all.filter((item) => item.ownerId)))
  }
  return ownerId ? all.filter((item) => item.ownerId === ownerId) : []
}

function saveQueue(ownerId: string, queue: RoundSessionOperation[], processedIds?: Set<string>) {
  if (!isBrowser()) return
  const preserved = readAllQueue().filter((item) => item.ownerId !== ownerId || (processedIds !== undefined && !processedIds.has(item.id)))
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...preserved, ...queue]))
  notifyQueueChanged()
}

function readAllDroppedQueue() {
  if (!isBrowser()) return [] as DroppedRoundSessionOperation[]
  try {
    const raw = window.localStorage.getItem(DROPPED_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as DroppedRoundSessionOperation[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function readDroppedQueue(ownerId = getOfflineOwnerContext().userId) {
  const all = readAllDroppedQueue()
  const legacy = all.filter((item) => !item.ownerId)
  if (legacy.length && quarantineLegacyOfflineRecords(DROPPED_STORAGE_KEY, legacy)) {
    window.localStorage.setItem(DROPPED_STORAGE_KEY, JSON.stringify(all.filter((item) => item.ownerId)))
  }
  return ownerId ? all.filter((item) => item.ownerId === ownerId) : []
}

function saveDroppedQueue(ownerId: string, queue: DroppedRoundSessionOperation[]) {
  if (!isBrowser()) return
  const preserved = readAllDroppedQueue().filter((item) => item.ownerId !== ownerId)
  window.localStorage.setItem(DROPPED_STORAGE_KEY, JSON.stringify([...preserved, ...queue.slice(0, 200)]))
  notifyQueueChanged()
}

function readAllSessionMap() {
  if (!isBrowser()) return {} as Record<string, string>
  try {
    const raw = window.localStorage.getItem(SESSION_MAP_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, string>
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function readSessionMap(ownerId = getOfflineOwnerContext().userId) {
  const all = readAllSessionMap() as Record<string, unknown>
  const legacyEntries = Object.entries(all).filter(([, value]) => typeof value === "string")
  if (legacyEntries.length && quarantineLegacyOfflineRecords(SESSION_MAP_KEY, legacyEntries)) {
    for (const [key] of legacyEntries) delete all[key]
    window.localStorage.setItem(SESSION_MAP_KEY, JSON.stringify(all))
  }
  if (!ownerId) return {} as Record<string, string>
  const scoped = all[ownerId]
  return scoped && typeof scoped === "object" ? scoped as Record<string, string> : {}
}

function saveSessionMap(ownerId: string, map: Record<string, string>) {
  if (!isBrowser()) return
  const all = readAllSessionMap() as Record<string, unknown>
  all[ownerId] = map
  window.localStorage.setItem(SESSION_MAP_KEY, JSON.stringify(all))
  notifyQueueChanged()
}

function quarantineDroppedOperation(item: RoundSessionOperation, reason: string) {
  if (!item.ownerId) return
  const queue = readDroppedQueue(item.ownerId)
  queue.unshift({
    ...item,
    droppedAt: new Date().toISOString(),
    dropReason: reason,
    lastError: reason,
  })
  saveDroppedQueue(item.ownerId, queue)
}

function normalizeErrorMessage(error: unknown) {
  if (!error) return ""
  if (typeof error === "string") return error
  if (typeof error === "object" && "message" in error) {
    return String((error as { message?: unknown }).message ?? "")
  }
  return String(error)
}

function isConnectivityError(message: string) {
  const normalized = message.toLowerCase()
  return normalized.includes("load failed") || normalized.includes("failed to fetch") || normalized.includes("network") || normalized.includes("offline") || normalized.includes("timed out") || normalized.includes("fetch")
}

function isRetryableSessionError(status: number, message: string) {
  const normalized = message.toLowerCase()
  if (status >= 500) return true
  return normalized.includes("service unavailable") ||
    normalized.includes("temporarily unavailable") ||
    normalized.includes("temporarily down") ||
    normalized.includes("bad gateway") ||
    normalized.includes("gateway timeout") ||
    normalized.includes("internal server error")
}

function isPermanentSessionError(message: string) {
  const normalized = message.toLowerCase()
  return normalized.includes("no autenticado") || normalized.includes("permiso") || normalized.includes("forbidden") || normalized.includes("row-level security") || normalized.includes("inválido") || normalized.includes("invalido")
    || normalized.includes("turno activo")
}

function isClosedSessionResponse(status: number, message: string) {
  if (status === 409) return true
  return message.toLowerCase().includes("ya está cerrada") || message.toLowerCase().includes("ya esta cerrada")
}

function createOperationId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function createOfflineRoundSessionId() {
  return `local-round-session-${createOperationId()}`
}

export function getOfflineRoundSessionQueueSize() {
  return readQueue().length
}

export function getQueuedOfflineRoundSessionOperations() {
  return readQueue()
}

export function getDroppedOfflineRoundSessionQueueSize() {
  return readDroppedQueue().length
}

export function getDroppedOfflineRoundSessionQueueSummary() {
  const summary = new Map<string, number>()
  for (const item of readDroppedQueue()) {
    summary.set(item.kind, (summary.get(item.kind) ?? 0) + 1)
  }
  return Array.from(summary.entries()).map(([kind, count]) => ({ kind, count }))
}

export function getDroppedOfflineRoundSessionQueueItems() {
  return readDroppedQueue()
}

export function removeDroppedOfflineRoundSessionQueueItem(id: string) {
  const itemId = String(id).trim()
  if (!itemId) return
  const ownerId = getOfflineOwnerContext().userId
  if (ownerId) saveDroppedQueue(ownerId, readDroppedQueue(ownerId).filter((item) => item.id !== itemId))
}

export function clearDroppedOfflineRoundSessionQueue() {
  const ownerId = getOfflineOwnerContext().userId
  if (ownerId) saveDroppedQueue(ownerId, [])
}

function queueOperation(ownerId: string, kind: RoundSessionOperationKind, sessionId: string, payload: RoundSessionOperationPayload, error?: string) {
  const queue = readQueue(ownerId)
  const existingIndex = queue.findIndex((item) => {
    if (item.kind !== kind || item.sessionId !== sessionId) return false
    if (kind === "finish") return true
    if (kind === "start") return true
    if (kind !== "event") return false
    const current = item.payload as RoundSessionEventPayload
    const next = payload as RoundSessionEventPayload
    return current.checkpointId === next.checkpointId && current.eventType === next.eventType && current.capturedAt === next.capturedAt
  })

  if (existingIndex >= 0) {
    queue[existingIndex] = {
      ...queue[existingIndex],
      payload,
      lastError: error ?? queue[existingIndex].lastError,
    }
    saveQueue(ownerId, queue)
    return queue[existingIndex]
  }

  const nextItem: RoundSessionOperation = {
    id: createOperationId(),
    ownerId,
    kind,
    sessionId,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: error,
  }
  queue.push(nextItem)
  saveQueue(ownerId, queue)
  return nextItem
}

async function postJson<TResponse>(supabase: SupabaseClient, path: string, body: Record<string, unknown>) {
  try {
    const response = await fetchInternalApi(supabase, path, {
      method: "POST",
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as TResponse & { error?: string }
    return {
      ok: response.ok,
      status: response.status,
      data,
      error: response.ok ? null : String(data.error ?? "Error inesperado en sesión de ronda."),
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: null as TResponse | null,
      error: normalizeErrorMessage(error) || "No se pudo ejecutar la operación de sesión de ronda.",
    }
  }
}

export function resolveOfflineRoundSessionId(sessionId: string) {
  const sessionMap = readSessionMap()
  return sessionMap[sessionId] ?? sessionId
}

export async function startRoundSessionWithOffline(supabase: SupabaseClient, payload: Omit<RoundSessionStartPayload, "localSessionId"> & { localSessionId?: string }) : Promise<QueueRoundSessionResult> {
  const localSessionId = String(payload.localSessionId ?? "").trim() || createOfflineRoundSessionId()
  const requestPayload: RoundSessionStartPayload = { ...payload, localSessionId, idempotencyKey: String(payload.idempotencyKey ?? localSessionId).trim() || localSessionId }

  if (!isBrowser() || window.navigator.onLine) {
    const response = await postJson<{ sessionId?: string }>(supabase, "/api/rounds/sessions/start", requestPayload)
    if (response.ok) {
      const sessionId = String(response.data?.sessionId ?? "").trim()
      if (sessionId) {
        const owner = await getVerifiedOfflineOwner(supabase)
        if (!owner) return { ok: false, queued: false, error: "La sesión autenticada cambió antes de iniciar la ronda." }
        const sessionMap = readSessionMap(owner.userId!)
        sessionMap[localSessionId] = sessionId
        saveSessionMap(owner.userId!, sessionMap)
        return { ok: true, queued: false, sessionId }
      }
    }

    const message = String(response.error ?? "")
    if (!isConnectivityError(message) && !isRetryableSessionError(response.status, message)) {
      return { ok: false, queued: false, error: message || "No se pudo iniciar la sesión de ronda." }
    }
  }

  const owner = await getVerifiedOfflineOwner(supabase)
  if (!owner) return { ok: false, queued: false, error: "No hay una sesión autenticada disponible para guardar la ronda offline." }
  queueOperation(owner.userId!, "start", localSessionId, requestPayload, "offline")
  return { ok: true, queued: true, sessionId: localSessionId }
}

export async function sendRoundEventForSessionWithOffline(supabase: SupabaseClient, payload: RoundSessionEventPayload): Promise<QueueRoundSessionResult> {
  const requestPayload: RoundSessionEventPayload = { ...payload, idempotencyKey: String(payload.idempotencyKey ?? createOperationId()).trim() || createOperationId() }
  const mappedSessionId = resolveOfflineRoundSessionId(requestPayload.sessionId)
  const shouldQueueDirectly = mappedSessionId.startsWith("local-round-session-") || (isBrowser() && !window.navigator.onLine)

  if (!shouldQueueDirectly) {
    const response = await postJson<{ ok?: boolean }>(supabase, `/api/rounds/sessions/${encodeURIComponent(mappedSessionId)}/event`, {
      ...requestPayload,
      sessionId: mappedSessionId,
    })
    if (response.ok || isClosedSessionResponse(response.status, String(response.error ?? ""))) {
      return { ok: true, queued: false, sessionId: mappedSessionId }
    }

    const message = String(response.error ?? "")
    if (!isConnectivityError(message) && !isRetryableSessionError(response.status, message)) {
      return { ok: false, queued: false, error: message || "No se pudo guardar el evento de ronda." }
    }
  }

  const owner = await getVerifiedOfflineOwner(supabase)
  if (!owner) return { ok: false, queued: false, error: "No hay una sesión autenticada disponible para guardar el evento offline." }
  queueOperation(owner.userId!, "event", requestPayload.sessionId, requestPayload, "offline")
  return { ok: true, queued: true, sessionId: requestPayload.sessionId }
}

export async function finishRoundSessionWithOffline(supabase: SupabaseClient, payload: RoundSessionFinishPayload): Promise<QueueRoundSessionResult> {
  const mappedSessionId = resolveOfflineRoundSessionId(payload.sessionId)
  const shouldQueueDirectly = mappedSessionId.startsWith("local-round-session-") || (isBrowser() && !window.navigator.onLine)

  if (!shouldQueueDirectly) {
    const response = await postJson<{ ok?: boolean }>(supabase, `/api/rounds/sessions/${encodeURIComponent(mappedSessionId)}/finish`, {
      ...payload,
      sessionId: mappedSessionId,
    })
    if (response.ok || isClosedSessionResponse(response.status, String(response.error ?? ""))) {
      return { ok: true, queued: false, sessionId: mappedSessionId }
    }

    const message = String(response.error ?? "")
    if (!isConnectivityError(message) && !isRetryableSessionError(response.status, message)) {
      return { ok: false, queued: false, error: message || "No se pudo cerrar la sesión de ronda." }
    }
  }

  const owner = await getVerifiedOfflineOwner(supabase)
  if (!owner) return { ok: false, queued: false, error: "No hay una sesión autenticada disponible para cerrar la ronda offline." }
  queueOperation(owner.userId!, "finish", payload.sessionId, payload, "offline")
  return { ok: true, queued: true, sessionId: payload.sessionId }
}

export async function flushOfflineRoundSessionOperations(supabase: SupabaseClient) {
  const owner = await getVerifiedOfflineOwner(supabase)
  if (!owner) return { synced: 0, failed: 0, pending: 0, dropped: 0 }
  const queue = readQueue(owner.userId!)
  if (!queue.length) return { synced: 0, failed: 0, pending: 0, dropped: 0 }

  let synced = 0
  let failed = 0
  let dropped = 0
  const pending: RoundSessionOperation[] = []
  const sessionMap = readSessionMap(owner.userId!)

  for (const item of queue) {
    const currentOwner = await getVerifiedOfflineOwner(supabase)
    if (!currentOwner || currentOwner.userId !== owner.userId || currentOwner.generation !== owner.generation) {
      return { synced, failed, pending: readQueue(owner.userId).length, dropped }
    }
    if (item.kind === "start") {
      const payload = item.payload as RoundSessionStartPayload
      if (sessionMap[item.sessionId]) {
        synced += 1
        continue
      }

      const response = await postJson<{ sessionId?: string }>(supabase, "/api/rounds/sessions/start", payload)
      if (response.ok) {
        const serverSessionId = String(response.data?.sessionId ?? "").trim()
        if (serverSessionId) {
          sessionMap[item.sessionId] = serverSessionId
          saveSessionMap(owner.userId!, sessionMap)
          synced += 1
          continue
        }
      }

      const message = String(response.error ?? "")
      const nextAttempts = item.attempts + 1
      if (isConnectivityError(message)) {
        if (nextAttempts < MAX_RETRY_ATTEMPTS) pending.push({ ...item, attempts: nextAttempts, lastError: message })
        else {
          quarantineDroppedOperation(item, message || "Exceso de reintentos iniciando sesión offline.")
          dropped += 1
        }
        failed += 1
        continue
      }

      if (isPermanentSessionError(message) || nextAttempts >= MAX_RETRY_ATTEMPTS) {
        quarantineDroppedOperation(item, message || "Error permanente iniciando sesión offline.")
        dropped += 1
        failed += 1
        continue
      }

      pending.push({ ...item, attempts: nextAttempts, lastError: message })
      failed += 1
      continue
    }

    const mappedSessionId = sessionMap[item.sessionId] ?? item.sessionId
    if (mappedSessionId.startsWith("local-round-session-")) {
      const hasPendingStart = queue.some((candidate) => candidate.kind === "start" && candidate.sessionId === item.sessionId)
      if (!hasPendingStart) {
        quarantineDroppedOperation(item, "La sesión offline asociada ya no existe y la operación quedó huérfana.")
        dropped += 1
        failed += 1
        continue
      }
      pending.push(item)
      continue
    }

    const path = item.kind === "event"
      ? `/api/rounds/sessions/${encodeURIComponent(mappedSessionId)}/event`
      : `/api/rounds/sessions/${encodeURIComponent(mappedSessionId)}/finish`
    const payload = { ...(item.payload as Record<string, unknown>), sessionId: mappedSessionId }
    const response = await postJson<{ ok?: boolean }>(supabase, path, payload)
    if (response.ok || isClosedSessionResponse(response.status, String(response.error ?? ""))) {
      synced += 1
      continue
    }

    const message = String(response.error ?? "")
    const nextAttempts = item.attempts + 1
    if (isConnectivityError(message)) {
      if (nextAttempts < MAX_RETRY_ATTEMPTS) pending.push({ ...item, attempts: nextAttempts, lastError: message })
      else {
        quarantineDroppedOperation(item, message || "Exceso de reintentos sincronizando sesión offline.")
        dropped += 1
      }
      failed += 1
      continue
    }

    if (isPermanentSessionError(message) || nextAttempts >= MAX_RETRY_ATTEMPTS) {
      quarantineDroppedOperation(item, message || "Error permanente sincronizando sesión offline.")
      dropped += 1
      failed += 1
      continue
    }

    pending.push({ ...item, attempts: nextAttempts, lastError: message })
    failed += 1
  }

  saveQueue(owner.userId!, pending, new Set(queue.map((item) => item.id)))
  return { synced, failed, pending: pending.length, dropped }
}
