import type { SupabaseClient } from "@supabase/supabase-js"

const OWNER_CONTEXT_KEY = "ho_offline_owner_context_v1"
const LEGACY_QUARANTINE_KEY = "ho_offline_legacy_quarantine_v1"

export type OfflineOwnerContext = { userId: string | null; generation: number }

function readContext(): OfflineOwnerContext {
  if (typeof window === "undefined") return { userId: null, generation: 0 }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OWNER_CONTEXT_KEY) ?? "{}") as Partial<OfflineOwnerContext>
    return {
      userId: typeof parsed.userId === "string" && parsed.userId.trim() ? parsed.userId.trim() : null,
      generation: Number.isSafeInteger(parsed.generation) ? Number(parsed.generation) : 0,
    }
  } catch {
    return { userId: null, generation: 0 }
  }
}

function writeContext(next: OfflineOwnerContext) {
  if (typeof window === "undefined") return
  window.localStorage.setItem(OWNER_CONTEXT_KEY, JSON.stringify(next))
  window.dispatchEvent(new Event("storage"))
}

export function getOfflineOwnerContext() {
  return readContext()
}

export function setOfflineOwner(userId: string | null | undefined) {
  const current = readContext()
  const normalized = String(userId ?? "").trim() || null
  if (current.userId === normalized) return current
  const next = { userId: normalized, generation: current.generation + 1 }
  writeContext(next)
  return next
}

export async function getVerifiedOfflineOwner(supabase: SupabaseClient) {
  const context = readContext()
  if (!context.userId) return null
  const isOffline = typeof window !== "undefined" && !window.navigator.onLine
  try {
    const { data } = await supabase.auth.getSession()
    const sessionUserId = String(data.session?.user?.id ?? "").trim()
    if (sessionUserId) return sessionUserId === context.userId ? context : null
    return isOffline ? context : null
  } catch {
    return isOffline ? context : null
  }
}

export function quarantineLegacyOfflineRecords(scope: string, records: unknown[]) {
  if (!records.length || typeof window === "undefined") return true
  try {
    const existing = JSON.parse(window.localStorage.getItem(LEGACY_QUARANTINE_KEY) ?? "[]")
    const entries = Array.isArray(existing) ? existing : []
    const known = new Set(entries.map((entry) => `${String(entry?.scope ?? "")}:${JSON.stringify(entry?.record ?? null)}`))
    for (const record of records) {
      const fingerprint = `${scope}:${JSON.stringify(record)}`
      if (!known.has(fingerprint)) entries.push({ scope, record, quarantinedAt: new Date().toISOString() })
    }
    window.localStorage.setItem(LEGACY_QUARANTINE_KEY, JSON.stringify(entries.slice(-500)))
    return true
  } catch {
    // Quarantine is best effort; callers retain the original record on failure.
    return false
  }
}
