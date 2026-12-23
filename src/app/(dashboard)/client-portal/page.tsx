"use client"

import { useState } from "react"
import { Activity, Building2, CalendarDays, Clock3, Download, FileSpreadsheet, Loader2, RefreshCw, Route, Search, ShieldCheck, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useClientPortalContext } from "@/hooks/use-client-portal-context"
import { useToast } from "@/hooks/use-toast"

function formatDateTime(value: string | null) {
  if (!value) return "Pendiente"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "Sin fecha" : date.toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short" })
}

function formatDuration(minutes: number) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0 h"
  return `${(minutes / 60).toFixed(1)} h`
}

function getCostaRicaDateValue() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function formatDateValue(value: string) {
  const date = new Date(`${value}T12:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-CR", { day: "numeric", month: "short", year: "numeric" })
}

function EmptyRows({ label }: { label: string }) {
  return <TableRow><TableCell colSpan={6} className="h-28 text-center text-white/45">No hay {label} en este período.</TableCell></TableRow>
}

export default function ClientPortalPage() {
  const [days, setDays] = useState(1)
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [appliedRange, setAppliedRange] = useState<{ from: string; to: string } | null>(null)
  const [exporting, setExporting] = useState<"pdf" | "excel" | null>(null)
  const query = appliedRange
    ? `from=${encodeURIComponent(appliedRange.from)}&to=${encodeURIComponent(appliedRange.to)}`
    : `days=${days}`
  const { data, isLoading, error, reload } = useClientPortalContext(query)
  const { toast } = useToast()
  const today = getCostaRicaDateValue()
  const periodLabel = appliedRange
    ? appliedRange.from === appliedRange.to
      ? formatDateValue(appliedRange.from)
      : `${formatDateValue(appliedRange.from)} - ${formatDateValue(appliedRange.to)}`
    : days === 1
      ? "Hoy"
      : `Últimos ${days} días`

  const applyCustomRange = () => {
    if (!dateFrom || !dateTo) {
      toast({ title: "Fechas incompletas", description: "Seleccione la fecha inicial y la fecha final.", variant: "destructive" })
      return
    }
    if (dateFrom > dateTo) {
      toast({ title: "Rango inválido", description: "La fecha inicial no puede ser posterior a la fecha final.", variant: "destructive" })
      return
    }
    setAppliedRange({ from: dateFrom, to: dateTo })
  }

  const exportRows = () => {
    if (!data) return []
    return [
      ...data.rounds.map((row) => ({ tipo: "Ronda", fecha: formatDateTime(row.occurredAt), puesto: row.postName, oficial: row.officerName, estado: row.status, detalle: `${row.checkpointsCompleted}/${row.checkpointsTotal} puntos` })),
      ...data.supervisions.map((row) => ({ tipo: "Supervisión", fecha: formatDateTime(row.occurredAt), puesto: row.postName, oficial: row.officerName, estado: row.status, detalle: row.type || row.observations })),
      ...data.attendance.map((row) => ({ tipo: "Asistencia", fecha: formatDateTime(row.checkInAt), puesto: row.postName, oficial: row.officerName, estado: row.checkOutAt ? "Turno cerrado" : "Turno abierto", detalle: formatDuration(row.workedMinutes) })),
    ]
  }

  const handleExport = async (format: "pdf" | "excel") => {
    if (!data) return
    setExporting(format)
    const rows = exportRows()
    const filename = `HO_${data.operation.name.replace(/[^a-z0-9]+/gi, "_").toUpperCase()}`
    try {
      const result = format === "excel"
        ? await (await import("@/lib/excel-export-utils")).exportToExcel(rows, "Resumen operativo", [
            { header: "TIPO", key: "tipo", width: 18 },
            { header: "FECHA", key: "fecha", width: 22 },
            { header: "PUESTO", key: "puesto", width: 28 },
            { header: "OFICIAL", key: "oficial", width: 28 },
            { header: "ESTADO", key: "estado", width: 18 },
            { header: "DETALLE", key: "detalle", width: 40 },
          ], filename)
        : (await import("@/lib/pdf-export-utils")).exportToPdf(`${data.operation.name} · ${periodLabel}`, ["TIPO", "FECHA", "PUESTO", "OFICIAL", "ESTADO", "DETALLE"], rows.map((row) => [row.tipo, row.fecha, row.puesto, row.oficial, row.estado, row.detalle]), filename)
      if (!result.ok) throw new Error(result.error)
    } catch (nextError) {
      toast({ title: "No se pudo generar el archivo", description: nextError instanceof Error ? nextError.message : "Intente nuevamente.", variant: "destructive" })
    } finally {
      setExporting(null)
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
      <section className="border-b border-white/10 pb-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 flex items-center gap-2 text-emerald-300"><Building2 className="size-4" /><span className="text-[11px] font-black uppercase">Operación asignada</span></div>
            <h1 className="break-words text-2xl font-black uppercase text-white sm:text-4xl">{data?.operation.name ?? "Portal operativo"}</h1>
            <p className="mt-2 max-w-2xl text-sm text-white/55">Visibilidad ejecutiva de rondas, supervisiones y cobertura de personal.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-9 items-center rounded border border-white/10 bg-white/[0.03] p-1" aria-label="Período del reporte">
              {[1, 7, 30, 90].map((value) => <button key={value} type="button" onClick={() => { setDays(value); setAppliedRange(null); setDateFrom(""); setDateTo("") }} className={`h-7 px-3 text-[11px] font-black ${!appliedRange && days === value ? "bg-emerald-400 text-black" : "text-white/55 hover:text-white"}`}>{value === 1 ? "Hoy" : `${value} D`}</button>)}
            </div>
            <Button variant="outline" size="sm" onClick={() => void reload(true)} disabled={isLoading} className="border-white/10 bg-white/[0.03] text-white"><RefreshCw className={`size-4 ${isLoading ? "animate-spin" : ""}`} /><span className="sr-only">Actualizar</span></Button>
            <Button variant="outline" size="sm" onClick={() => void handleExport("pdf")} disabled={!data || Boolean(exporting)} className="gap-2 border-white/10 bg-white/[0.03] text-white"><Download className="size-4" />PDF</Button>
            <Button size="sm" onClick={() => void handleExport("excel")} disabled={!data || Boolean(exporting)} className="gap-2 bg-emerald-400 text-black hover:bg-emerald-300"><FileSpreadsheet className="size-4" />Excel</Button>
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-2 border-t border-white/10 pt-4 sm:flex-row sm:items-end">
          <div className="flex items-center gap-2 pb-1 text-[10px] font-black uppercase text-white/55 sm:mr-2 sm:h-9">
            <CalendarDays className="size-4 text-emerald-300" />Buscar por fecha
          </div>
          <label className="grid gap-1 text-[9px] font-black uppercase text-white/45">
            Desde
            <Input type="date" value={dateFrom} max={dateTo || today} onChange={(event) => setDateFrom(event.target.value)} className="h-9 border-white/10 bg-white/[0.03] text-white sm:w-40" />
          </label>
          <label className="grid gap-1 text-[9px] font-black uppercase text-white/45">
            Hasta
            <Input type="date" value={dateTo} min={dateFrom || undefined} max={today} onChange={(event) => setDateTo(event.target.value)} className="h-9 border-white/10 bg-white/[0.03] text-white sm:w-40" />
          </label>
          <Button type="button" size="sm" onClick={applyCustomRange} disabled={isLoading} className="h-9 gap-2 bg-white/10 text-white hover:bg-white/15">
            <Search className="size-4" />Buscar
          </Button>
        </div>
      </section>

      {error ? <div className="border border-red-400/25 bg-red-400/10 p-4 text-sm text-red-100">{error.message}</div> : null}
      {data?.warnings?.length ? (
        <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.07] p-4 text-sm leading-6 text-amber-100">
          {data.warnings.join(" ")}
        </div>
      ) : null}
      {isLoading && !data ? <div className="flex h-52 items-center justify-center text-white/55"><Loader2 className="mr-2 size-5 animate-spin" />Cargando operación...</div> : null}

      {data ? (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Cumplimiento de ronda", value: `${data.summary.roundCompliance}%`, detail: `${data.summary.rounds} rondas`, icon: Route, color: "text-emerald-300" },
              { label: "Supervisiones", value: data.summary.supervisions, detail: periodLabel, icon: ShieldCheck, color: "text-sky-300" },
              { label: "Cobertura de puestos", value: `${data.summary.coveredPosts}/${data.summary.totalPosts}`, detail: `${data.summary.openShifts} turnos abiertos`, icon: Users, color: "text-amber-300" },
              { label: "Horas registradas", value: data.summary.workedHours, detail: `${data.summary.completedShifts} turnos cerrados`, icon: Clock3, color: "text-rose-300" },
            ].map((metric) => (
              <Card key={metric.label} className="rounded-md border-white/10 bg-white/[0.035]">
                <CardContent className="p-4 sm:p-5"><metric.icon className={`mb-4 size-5 ${metric.color}`} /><p className="text-2xl font-black text-white sm:text-3xl">{metric.value}</p><p className="mt-1 text-[10px] font-black uppercase text-white/65">{metric.label}</p><p className="mt-2 text-xs text-white/40">{metric.detail}</p></CardContent>
              </Card>
            ))}
          </section>

          <section className="space-y-3">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">Cobertura ahora</p>
                <h2 className="text-lg font-black uppercase text-white">Oficial en turno por puesto</h2>
              </div>
              <p className="text-xs text-white/45">
                {data.summary.coveredPosts} de {data.summary.totalPosts} puestos con oficial vigente
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.postCoverage.map((post) => (
                <Card key={post.postName} className={`rounded-md ${post.status === "EN_TURNO" ? "border-emerald-400/20 bg-emerald-400/[0.06]" : "border-white/10 bg-white/[0.02]"}`}>
                  <CardContent className="flex items-start justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-black uppercase text-white">{post.postName}</p>
                      <p className={`mt-2 text-sm font-bold ${post.officerName ? "text-white" : "text-white/45"}`}>
                        {post.officerName || "Sin oficial en turno"}
                      </p>
                      <p className="mt-1 text-[10px] uppercase text-white/40">
                        {post.checkInAt ? `Ingreso ${formatDateTime(post.checkInAt)}` : "Sin turno abierto"}
                      </p>
                    </div>
                    <Badge variant="outline" className={post.status === "EN_TURNO" ? "border-emerald-300/30 text-emerald-200" : "border-white/15 text-white/45"}>
                      {post.status === "EN_TURNO" ? "En turno" : "Pendiente"}
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>

          <Tabs defaultValue="rounds" className="space-y-4">
            <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b border-white/10 bg-transparent p-0">
              <TabsTrigger value="rounds" className="rounded-none border-b-2 border-transparent px-4 py-3 text-xs data-[state=active]:border-emerald-300 data-[state=active]:bg-transparent data-[state=active]:text-white">Rondas</TabsTrigger>
              <TabsTrigger value="supervisions" className="rounded-none border-b-2 border-transparent px-4 py-3 text-xs data-[state=active]:border-sky-300 data-[state=active]:bg-transparent data-[state=active]:text-white">Supervisiones</TabsTrigger>
              <TabsTrigger value="attendance" className="rounded-none border-b-2 border-transparent px-4 py-3 text-xs data-[state=active]:border-amber-300 data-[state=active]:bg-transparent data-[state=active]:text-white">Asistencia</TabsTrigger>
            </TabsList>

            <TabsContent value="rounds" className="overflow-x-auto border border-white/10 bg-white/[0.02]">
              <Table><TableHeader><TableRow className="border-white/10"><TableHead>Fecha</TableHead><TableHead>Puesto</TableHead><TableHead>Ronda</TableHead><TableHead>Oficial</TableHead><TableHead>Avance</TableHead><TableHead>Estado</TableHead></TableRow></TableHeader><TableBody>{data.rounds.length ? data.rounds.map((row) => <TableRow key={row.id} className="border-white/5"><TableCell>{formatDateTime(row.occurredAt)}</TableCell><TableCell>{row.postName}</TableCell><TableCell>{row.roundName}</TableCell><TableCell>{row.officerName}</TableCell><TableCell className="font-black text-emerald-300">{row.checkpointsCompleted}/{row.checkpointsTotal}</TableCell><TableCell><Badge variant="outline" className="border-white/15 text-white/70">{row.status || "Registrada"}</Badge></TableCell></TableRow>) : <EmptyRows label="rondas" />}</TableBody></Table>
            </TabsContent>
            <TabsContent value="supervisions" className="overflow-x-auto border border-white/10 bg-white/[0.02]">
              <Table><TableHeader><TableRow className="border-white/10"><TableHead>Fecha</TableHead><TableHead>Puesto</TableHead><TableHead>Oficial</TableHead><TableHead>Tipo</TableHead><TableHead>Estado</TableHead></TableRow></TableHeader><TableBody>{data.supervisions.length ? data.supervisions.map((row) => <TableRow key={row.id} className="border-white/5"><TableCell>{formatDateTime(row.occurredAt)}</TableCell><TableCell>{row.postName}</TableCell><TableCell>{row.officerName}</TableCell><TableCell>{row.type || "Revisión"}</TableCell><TableCell><Badge variant="outline" className="border-white/15 text-white/70">{row.status || "Registrada"}</Badge></TableCell></TableRow>) : <EmptyRows label="supervisiones" />}</TableBody></Table>
            </TabsContent>
            <TabsContent value="attendance" className="overflow-x-auto border border-white/10 bg-white/[0.02]">
              <Table><TableHeader><TableRow className="border-white/10"><TableHead>Entrada</TableHead><TableHead>Salida</TableHead><TableHead>Puesto</TableHead><TableHead>Oficial</TableHead><TableHead>Duración</TableHead><TableHead>Estado</TableHead></TableRow></TableHeader><TableBody>{data.attendance.length ? data.attendance.map((row) => <TableRow key={row.id} className="border-white/5"><TableCell>{formatDateTime(row.checkInAt)}</TableCell><TableCell>{formatDateTime(row.checkOutAt)}</TableCell><TableCell>{row.postName}</TableCell><TableCell>{row.officerName}</TableCell><TableCell>{formatDuration(row.workedMinutes)}</TableCell><TableCell><Badge variant="outline" className={row.checkOutAt ? "border-white/15 text-white/60" : "border-emerald-300/30 text-emerald-200"}>{row.checkOutAt ? "Cerrado" : "En curso"}</Badge></TableCell></TableRow>) : <EmptyRows label="turnos" />}</TableBody></Table>
            </TabsContent>
          </Tabs>
          <p className="flex items-center gap-2 text-[10px] uppercase text-white/35"><Activity className="size-3" />Actualizado {formatDateTime(data.generatedAt)} · {data.operation.posts.length} puestos activos</p>
        </>
      ) : null}
    </div>
  )
}