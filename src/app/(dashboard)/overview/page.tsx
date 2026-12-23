"use client"

import { useMemo } from "react"
import dynamic from "next/dynamic"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useOverviewData } from "@/hooks/use-overview-data"
import { AlertTriangle, ClipboardCheck, MapPin, Route, ShieldCheck } from "lucide-react"
import { PageHeader } from "@/components/layout/page-header"
import { StatCard } from "@/components/layout/stat-card"
import { Button } from "@/components/ui/button"
import Link from "next/link"

const TacticalMap = dynamic(
  () => import("@/components/ui/tactical-map").then((m) => m.TacticalMap),
  { ssr: false }
)

function isSameLocalDay(date: Date, now: Date) {
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}

function toDateSafe(value: unknown) {
  if (value && typeof value === "object") {
    const candidate = value as { toDate?: () => Date }
    if (typeof candidate.toDate === "function") {
      const d = candidate.toDate()
      if (!Number.isNaN(d.getTime())) return d
    }
  }
  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) return d
  }
  return null
}

function parseGpsPoint(raw: unknown): { lat: number; lng: number } | null {
  if (!raw) return null

  const parseNumber = (v: unknown) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null
    if (typeof v === "string") {
      const n = Number(v)
      return Number.isFinite(n) ? n : null
    }
    return null
  }

  const fromObject = (obj: Record<string, unknown>) => {
    const lat = parseNumber(obj.lat ?? obj.latitude)
    const lng = parseNumber(obj.lng ?? obj.lon ?? obj.long ?? obj.longitude)
    if (lat === null || lng === null) return null
    return { lat, lng }
  }

  if (typeof raw === "object") {
    return fromObject(raw as Record<string, unknown>)
  }

  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      return fromObject(parsed)
    } catch {
      return null
    }
  }

  return null
}

export default function OverviewPage() {
  const { supervisions, incidents, roundReports, isLoading, error } = useOverviewData()

  const todaySupervisions = useMemo(() => {
    const now = new Date()
    return (supervisions ?? []).filter((row) => {
      const d = toDateSafe(row.eventOccurredAt ?? row.createdAt)
      return !!d && isSameLocalDay(d, now)
    })
  }, [supervisions])

  const todayIncidents = useMemo(() => {
    const now = new Date()
    return (incidents ?? []).filter((row) => {
      const d = toDateSafe(row.time ?? row.createdAt)
      return !!d && isSameLocalDay(d, now)
    })
  }, [incidents])

  const todayRounds = useMemo(() => {
    const now = new Date()
    return (roundReports ?? []).filter((row) => {
      const d = toDateSafe(row.createdAt)
      return !!d && isSameLocalDay(d, now)
    })
  }, [roundReports])

  const criticalIncidents = useMemo(
    () => todayIncidents.filter((i) => String(i.priorityLevel ?? "").toLowerCase() === "critical").length,
    [todayIncidents]
  )

  const welcomeOperation = useMemo(() => {
    const counts = new Map<string, number>()
    todaySupervisions.forEach((r) => {
      const op = String(r.operationName ?? "").trim()
      if (!op) return
      counts.set(op, (counts.get(op) ?? 0) + 1)
    })
    if (counts.size === 0) return "OPERACION GENERAL"
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0]
  }, [todaySupervisions])

  const visitMarkers = useMemo(() => {
    return todaySupervisions
      .map((r) => {
        const gps = parseGpsPoint(r.gps)
        if (!gps) return null
        const status = String(r.status ?? "")
        return {
          lng: gps.lng,
          lat: gps.lat,
          color: status.includes("NOVEDAD") ? "#ef4444" : "#10b981",
          title: `${String(r.reviewPost ?? "Punto")} | ${String(r.officerName ?? "Oficial")}`,
        }
      })
      .filter(Boolean) as Array<{ lng: number; lat: number; color: string; title: string }>
  }, [todaySupervisions])

  const mapCenter = useMemo<[number, number]>(() => {
    if (!visitMarkers.length) return [-84.0907, 9.9281]
    const first = visitMarkers[0]
    return [first.lng, first.lat]
  }, [visitMarkers])

  const recentActivity = useMemo(() => [
    ...todaySupervisions.map((record) => ({
      id: `supervision-${record.id}`,
      label: record.reviewPost || record.operationName || "Supervisión",
      detail: record.officerName || "Visita registrada",
      status: record.status || "Registrada",
      href: "/supervision",
    })),
    ...todayIncidents.map((record) => ({
      id: `incident-${record.id}`,
      label: record.title || "Incidente",
      detail: record.priorityLevel ? `Prioridad ${record.priorityLevel}` : "Incidente registrado",
      status: record.status || "Reportado",
      href: "/incidents",
    })),
    ...todayRounds.map((record) => ({
      id: `round-${record.id}`,
      label: record.postName || "Boleta de ronda",
      detail: record.officerName || `${record.checkpointsCompleted ?? 0}/${record.checkpointsTotal ?? 0} checkpoints`,
      status: record.status || "Registrada",
      href: "/rounds",
    })),
  ].slice(0, 5), [todayIncidents, todayRounds, todaySupervisions])

  return (
    <div className="mx-auto max-w-7xl animate-in space-y-6 p-4 fade-in duration-300 sm:p-6 md:p-10">
      <PageHeader
        eyebrow="Centro de operaciones"
        title="Panel general"
        description="Resumen del día con actividad verificada, alertas y accesos operativos prioritarios."
        actions={
          <Button asChild variant="outline" className="border-white/10 bg-white/[0.03] text-white hover:bg-white/10">
            <Link href="/supervision"><ClipboardCheck /> Nueva supervisión</Link>
          </Button>
        }
      />

      {error ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-4 py-3 text-sm text-amber-100">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>No se pudo actualizar el resumen. Se muestran los últimos datos disponibles.</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard
          label="Supervisiones hoy"
          value={isLoading ? "..." : todaySupervisions.length}
          description="Visitas reportadas en campo durante el día."
          icon={ShieldCheck}
          tone="neutral"
        />
        <StatCard
          label="Incidentes hoy"
          value={todayIncidents.length}
          description={<><span className="font-black text-red-300">{criticalIncidents}</span> críticos abiertos en el día.</>}
          icon={AlertTriangle}
          tone={criticalIncidents > 0 ? "danger" : "warning"}
        />
        <StatCard
          label="Rondas hoy"
          value={todayRounds.length}
          description="Boletas verificadas y registradas durante el día."
          icon={Route}
          tone="success"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.75fr)]">
        <Card className="overflow-hidden border-white/10 bg-[#0c0c0c]">
          <CardHeader className="border-b border-white/5 pb-4">
            <CardTitle className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
              <MapPin className="size-4 text-primary" />
              Actividad en terreno
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-5">
            <div className="h-[320px] overflow-hidden rounded-lg border border-white/10">
              <TacticalMap center={mapCenter} zoom={10} markers={visitMarkers} className="h-full w-full" />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-[10px] font-black uppercase text-white/60">
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-green-500" /> Cumplimiento</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-red-500" /> Con novedad</span>
              <span className="text-white/40">{visitMarkers.length} puntos GPS hoy</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-white/10 bg-[#0c0c0c]">
          <CardHeader className="border-b border-white/5 pb-4">
            <CardTitle className="text-sm font-black uppercase tracking-wider text-white">Actividad reciente</CardTitle>
          </CardHeader>
          <CardContent className="pt-2">
            {recentActivity.length > 0 ? (
              <div className="divide-y divide-white/5">
                {recentActivity.map((activity) => (
                  <Link key={activity.id} href={activity.href} className="group flex items-start justify-between gap-3 py-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white group-hover:text-primary">{activity.label}</p>
                      <p className="mt-1 truncate text-xs text-white/45">{activity.detail}</p>
                    </div>
                    <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[9px] font-black uppercase text-white/55">
                      {activity.status}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="flex min-h-72 flex-col items-center justify-center px-5 text-center">
                <ShieldCheck className="mb-3 size-8 text-white/20" />
                <p className="text-sm font-bold text-white">Sin actividad registrada hoy</p>
                <p className="mt-1 text-xs leading-5 text-white/40">Las rondas, supervisiones e incidentes aparecerán aquí.</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
