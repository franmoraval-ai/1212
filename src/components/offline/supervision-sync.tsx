"use client"

import { useEffect, useState } from "react"
import { useSupabase } from "@/supabase"
import { useToast } from "@/hooks/use-toast"
import { getOfflineOwnerContext } from "@/lib/offline-owner"
import { fetchInternalApi } from "@/lib/internal-api"
import { pendingEntries, removeEntry, sameOwner, supervisionChange, writeEntry, type Entry } from "@/lib/supervision-store"

export function SupervisionSync() {
  const { user, supabase } = useSupabase()
  const uid = user?.uid
  const { toast } = useToast()
  const [entries, setEntries] = useState<Entry[]>([])
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const owner = getOfflineOwnerContext()
    if (!uid || owner.userId !== uid || typeof indexedDB === "undefined") return
    let stopped = false
    let running = false
    let changed = false
    let forced = retry > 0
    const active = () => !stopped && sameOwner(owner)
    async function flush() {
      const rows = await pendingEntries(owner)
      if (!active()) return
      setEntries(rows)
      if (!navigator.onLine) return
      for (const entry of rows) {
        if (!active() || !navigator.onLine) return
        if (!forced && (entry.problem || (entry.next ?? 0) > Date.now())) continue
        setBusy(true)
        let problem = ""
        let confirmed = false
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 45000)
        try {
          const response = await fetchInternalApi(supabase, "/api/supervisions", {
            method: "POST", body: JSON.stringify(entry.data), supervisionOwner: owner, signal: controller.signal,
          })
          const result = await response.json().catch(() => null)
          confirmed = response.ok && result?.ok === true && result.id === entry.id
          if (!confirmed && (response.ok || [400,403,409,413,422].includes(response.status))) {
            problem = response.status === 409 ? "Posible duplicado. Verifique el historial antes de reintentar." :
              String(result?.error || "Falta confirmación del servidor")
          }
        } catch { /* Keep the item for the next network attempt. */ }
        finally { clearTimeout(timer) }
        if (!active()) return
        if (confirmed) {
          await removeEntry(owner, entry.id)
          if (active()) {
            window.dispatchEvent(new Event("ho:supervision-confirmed"))
            toast({ title: "Fiscalización sincronizada", description: String(entry.data.review_post ?? "") })
          }
        } else {
          const attempts = (entry.attempts ?? 0) + 1
          await writeEntry(owner, { ...entry, attempts, problem, next: Date.now() + Math.min(300000, 15000 * 2 ** Math.min(attempts, 5)) })
        }
      }
      forced = false
    }
    async function tick() {
      if (!active()) return
      if (running) { changed = true; return }
      running = true
      try {
        if (navigator.locks) await navigator.locks.request("ho-supervision-" + uid, flush)
        else await flush()
        const current = await pendingEntries(owner)
        if (active()) setEntries(current)
      } catch {
        if (active()) toast({ title: "Revise el almacenamiento de supervisiones", variant: "destructive" })
      } finally {
        running = false
        if (active()) setBusy(false)
        if (changed && active()) { changed = false; void tick() }
      }
    }
    void tick()
    const interval = window.setInterval(tick, 30000)
    window.addEventListener("online", tick)
    window.addEventListener(supervisionChange, tick)
    document.addEventListener("visibilitychange", tick)
    return () => {
      stopped = true
      clearInterval(interval)
      window.removeEventListener("online", tick)
      window.removeEventListener(supervisionChange, tick)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [uid, supabase, toast, retry])

  const mine = entries.filter(item => item.owner === uid)
  if (!mine.length) return null
  return <details className="fixed bottom-16 right-3 z-50 max-h-[45vh] max-w-[90vw] overflow-auto rounded-lg border border-amber-400 bg-black p-3 text-xs text-white">
    <summary className="cursor-pointer text-amber-300">{busy ? "Sincronizando" : "Fiscalizaciones locales"} ({mine.length})</summary>
    {mine.map(item => <p className="mt-2 max-w-xs" key={item.id}>
      {String(item.data.review_post)} · {new Date(item.saved).toLocaleString()} · {item.id.slice(0,8)}
      <br />{item.problem || "Pendiente de confirmación"}
    </p>)}
    <button type="button" className="mt-3 underline" disabled={busy} onClick={() => setRetry(n => n+1)}>Reintentar envío</button>
  </details>
}
