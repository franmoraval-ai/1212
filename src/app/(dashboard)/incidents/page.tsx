"use client"

import { useEffect, useMemo, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { 
  CirclePlus,
  Loader2,
  ShieldAlert,
  Trash2,
  FileSpreadsheet,
  FileDown,
  MessageSquarePlus,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  CircleCheck,
} from "lucide-react"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useIncidentsData } from "@/hooks/use-incidents-data"
import { useToast } from "@/hooks/use-toast"
import { useSupabase, useUser } from "@/supabase"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { TableSkeleton } from "@/components/ui/table-skeleton"
import { fetchInternalApi } from "@/lib/internal-api"
import { PageHeader } from "@/components/layout/page-header"
import { StatCard } from "@/components/layout/stat-card"
import { EmptyState } from "@/components/layout/empty-state"

function toDateSafe(value: unknown) {
  if (value && typeof value === "object") {
    const candidate = value as { toDate?: () => Date }
    if (typeof candidate.toDate === "function") {
      const parsed = candidate.toDate()
      if (!Number.isNaN(parsed.getTime())) return parsed
    }
  }
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return null
}

function formatIncidentDate(value: unknown) {
  return toDateSafe(value)?.toLocaleDateString?.() || "Pendiente"
}

type IncidentFollowUp = {
  id: string
  note: string
  createdAt?: string | null
  createdByUserId?: string
  createdByEmail?: string
  createdByName?: string
}

export default function IncidentsPage() {
  const [description, setDescription] = useState("")
  const [type, setType] = useState("")
  const [location, setLocation] = useState("")
  const [isOpen, setIsOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [closingIncidentId, setClosingIncidentId] = useState<string | null>(null)
  const [resolutionNote, setResolutionNote] = useState("")
  const [isClosing, setIsClosing] = useState(false)
  const [followUpIncidentId, setFollowUpIncidentId] = useState<string | null>(null)
  const [followUps, setFollowUps] = useState<IncidentFollowUp[]>([])
  const [followUpNote, setFollowUpNote] = useState("")
  const [isFollowUpsLoading, setIsFollowUpsLoading] = useState(false)
  const [isSavingFollowUp, setIsSavingFollowUp] = useState(false)
  const [filterPriority, setFilterPriority] = useState<string>("TODOS")
  const [filterStatus, setFilterStatus] = useState<string>("TODOS")
  const [searchTerm, setSearchTerm] = useState("")
  const [page, setPage] = useState(1)
  const { toast } = useToast()
  const { supabase, user } = useSupabase()
  const { user: appUser, isUserLoading } = useUser()
  const canManageIncidents = Number(appUser?.roleLevel ?? 1) >= 2
  const isL4 = Number(appUser?.roleLevel ?? 1) >= 4
  const { incidents, assignees, isLoading: loading, error: incidentsError, reload } = useIncidentsData()

  const mutateIncident = async (method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>) => {
    const response = await fetchInternalApi(supabase, "/api/incidents", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

    const payload = (await response.json().catch(() => ({}))) as { error?: string; ok?: boolean }
    return {
      ok: response.ok,
      status: response.status,
      error: String(payload.error ?? "No se pudo completar la operación."),
    }
  }

  const filteredIncidents = useMemo(() => {
    const query = searchTerm.trim().toLocaleLowerCase()
    return incidents.filter((incident) => {
      const matchPriority = filterPriority === "TODOS" || incident.priorityLevel === filterPriority
      const matchStatus = filterStatus === "TODOS" || (incident.status ?? "Abierto") === filterStatus
      const searchable = [
        incident.incidentType,
        incident.location,
        incident.description,
        incident.assignedToName,
        incident.assignedToEmail,
      ].map((value) => String(value ?? "").toLocaleLowerCase()).join(" ")
      return matchPriority && matchStatus && (!query || searchable.includes(query))
    })
  }, [filterPriority, filterStatus, incidents, searchTerm])
  const pageSize = 10
  const totalPages = Math.max(1, Math.ceil(filteredIncidents.length / pageSize))
  const visibleIncidents = filteredIncidents.slice((page - 1) * pageSize, page * pageSize)
  const criticalOpenCount = incidents.filter((incident) =>
    incident.priorityLevel === "Critical" && incident.status !== "Cerrado"
  ).length
  const openCount = incidents.filter((incident) => incident.status !== "Cerrado").length
  const closedCount = incidents.length - openCount

  useEffect(() => {
    setPage(1)
  }, [filterPriority, filterStatus, searchTerm])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  const handleAnalyzeAndSave = async () => {
    if (!description || !type || !location) {
      toast({
        title: "Error de Validación",
        description: "Por favor complete los campos requeridos.",
        variant: "destructive"
      })
      return
    }

    try {
      const result = await mutateIncident("POST", {
        description,
        incidentType: type,
        location,
        lugar: location,
        priorityLevel: "Medium",
        reasoning: "Prioridad asignada manualmente",
        reportedBy: "SISTEMA TÁCTICO",
        status: "Abierto"
      })
      if (!result.ok) {
        toast({ title: "Error", description: result.error, variant: "destructive" })
        return
      }

      toast({
        title: "Incidente Registrado",
        description: "El incidente ha sido guardado exitosamente.",
      })
      void reload(false)
      
      setIsOpen(false)
      setDescription("")
      setType("")
      setLocation("")
    } catch (error) {
      toast({
        title: "Error",
        description: "No se pudo guardar el incidente.",
        variant: "destructive"
      })
    }
  }

  const handleStatusChange = async (id: string, status: string) => {
    if (!canManageIncidents) {
      toast({ title: "Sin permiso", description: "Solo L2-L4 pueden actualizar el estado de incidentes.", variant: "destructive" })
      return
    }

    if (status === "Cerrado") {
      setClosingIncidentId(id)
      setResolutionNote("")
      return
    }

    try {
      const result = await mutateIncident("PATCH", { id, status })
      if (!result.ok) throw new Error(result.error)
      toast({
        title: "Estado actualizado",
        description: `Incidente marcado como ${status}.`,
      })
      void reload(false)
    } catch (error) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "No se pudo actualizar el estado.", variant: "destructive" })
    }
  }

  const handleCloseIncident = async () => {
    if (!closingIncidentId) return
    if (!resolutionNote.trim()) {
      toast({ title: "Resolución requerida", description: "Documente cómo se resolvió el incidente.", variant: "destructive" })
      return
    }

    setIsClosing(true)
    try {
      const result = await mutateIncident("PATCH", {
        id: closingIncidentId,
        status: "Cerrado",
        resolutionNote: resolutionNote.trim(),
      })
      if (!result.ok) throw new Error(result.error)
      toast({ title: "Incidente cerrado", description: "La resolución quedó registrada." })
      setClosingIncidentId(null)
      setResolutionNote("")
      void reload(false)
    } catch (error) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "No se pudo cerrar el incidente.", variant: "destructive" })
    } finally {
      setIsClosing(false)
    }
  }

  const handleAssigneeChange = async (id: string, assignedToUserId: string) => {
    if (!canManageIncidents) {
      toast({ title: "Sin permiso", description: "Solo L2-L4 pueden asignar responsables.", variant: "destructive" })
      return
    }

    try {
      const result = await mutateIncident("PATCH", {
        id,
        assignedToUserId: assignedToUserId === "UNASSIGNED" ? "" : assignedToUserId,
      })
      if (!result.ok) throw new Error(result.error)
      toast({
        title: assignedToUserId === "UNASSIGNED" ? "Responsable removido" : "Responsable asignado",
        description: "El seguimiento del incidente fue actualizado.",
      })
      void reload(false)
    } catch (error) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "No se pudo actualizar el responsable.", variant: "destructive" })
    }
  }

  const openFollowUps = async (id: string) => {
    setFollowUpIncidentId(id)
    setFollowUpNote("")
    setFollowUps([])
    setIsFollowUpsLoading(true)
    try {
      const response = await fetchInternalApi(supabase, `/api/incidents/${id}/follow-ups`, { method: "GET" })
      const payload = (await response.json().catch(() => ({}))) as { error?: string; followUps?: IncidentFollowUp[] }
      if (!response.ok) throw new Error(String(payload.error ?? "No se pudo cargar el seguimiento."))
      setFollowUps(Array.isArray(payload.followUps) ? payload.followUps : [])
    } catch (error) {
      setFollowUpIncidentId(null)
      toast({ title: "Error", description: error instanceof Error ? error.message : "No se pudo cargar el seguimiento.", variant: "destructive" })
    } finally {
      setIsFollowUpsLoading(false)
    }
  }

  const handleAddFollowUp = async () => {
    if (!followUpIncidentId || !followUpNote.trim()) {
      toast({ title: "Seguimiento requerido", description: "Escriba la acción o avance registrado.", variant: "destructive" })
      return
    }

    setIsSavingFollowUp(true)
    try {
      const response = await fetchInternalApi(supabase, `/api/incidents/${followUpIncidentId}/follow-ups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: followUpNote.trim() }),
      })
      const payload = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(String(payload.error ?? "No se pudo registrar el seguimiento."))
      setFollowUpNote("")
      await openFollowUps(followUpIncidentId)
      toast({ title: "Seguimiento registrado", description: "La bitácora del incidente fue actualizada." })
    } catch (error) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "No se pudo registrar el seguimiento.", variant: "destructive" })
    } finally {
      setIsSavingFollowUp(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!canManageIncidents) {
      toast({ title: "Sin permiso", description: "Solo L2-L4 pueden eliminar incidentes.", variant: "destructive" })
      return
    }

    setIsDeleting(true)
    try {
      const result = await mutateIncident("DELETE", { id })
      if (!result.ok) throw new Error(result.error)
      toast({
        title: "Eliminado",
        description: "El incidente se eliminó correctamente.",
      })
      void reload(false)
    } catch {
      toast({ title: "Error", description: "No se pudo eliminar el registro.", variant: "destructive" })
    } finally {
      setIsDeleting(false)
    }
  }

  const handleExportExcel = async () => {
    const { exportToExcel } = await import("@/lib/excel-export-utils")
    const rows = filteredIncidents.map((i) => ({
      fecha: formatIncidentDate(i.time ?? i.createdAt),
      tipo: i.incidentType || "—",
      ubicacion: i.location || "—",
      descripcion: String(i.description ?? "").slice(0, 100),
      prioridad: i.priorityLevel || "—",
      estado: i.status ?? "Abierto",
      resolucion: i.resolutionNote || "—",
      cerradoPor: i.resolvedByEmail || i.resolvedByUserId || "—",
      fechaCierre: formatIncidentDate(i.resolvedAt),
    }))
    const result = await exportToExcel(
      rows,
      "Incidentes",
      [
        { header: "FECHA", key: "fecha", width: 15 },
        { header: "TIPO", key: "tipo", width: 25 },
        { header: "UBICACIÓN", key: "ubicacion", width: 20 },
        { header: "DESCRIPCIÓN", key: "descripcion", width: 40 },
        { header: "PRIORIDAD", key: "prioridad", width: 12 },
        { header: "ESTADO", key: "estado", width: 12 },
        { header: "RESOLUCIÓN", key: "resolucion", width: 45 },
        { header: "CERRADO POR", key: "cerradoPor", width: 28 },
        { header: "FECHA CIERRE", key: "fechaCierre", width: 18 },
      ],
      "HO_INCIDENTES"
    )
    if (result.ok) toast({ title: "Excel descargado", description: "Archivo generado correctamente." })
    else toast({ title: "Error al exportar", description: result.error, variant: "destructive" })
  }

  const handleExportPdf = async () => {
    const { exportToPdf } = await import("@/lib/pdf-export-utils")
    const rows = filteredIncidents.map((i) => [
      formatIncidentDate(i.time ?? i.createdAt),
      String(i.incidentType ?? "—").slice(0, 20),
      String(i.location ?? "—").slice(0, 15),
      String(i.description ?? "—").slice(0, 40),
      i.priorityLevel || "—",
      i.status ?? "Abierto",
      String(i.resolutionNote || "—").slice(0, 60),
      String(i.resolvedByEmail || i.resolvedByUserId || "—").slice(0, 30),
      formatIncidentDate(i.resolvedAt),
    ]) as (string | number)[][]
    const result = await exportToPdf(
      "INCIDENTES",
      ["FECHA", "TIPO", "UBICACIÓN", "DESCRIPCIÓN", "PRIORIDAD", "ESTADO", "RESOLUCIÓN", "CERRADO POR", "FECHA CIERRE"],
      rows,
      "HO_INCIDENTES"
    )
    if (result.ok) toast({ title: "PDF descargado", description: "Archivo generado correctamente." })
    else toast({ title: "Error al exportar", description: result.error, variant: "destructive" })
  }

  if (isUserLoading) return null

  return (
    <div className="relative mx-auto min-h-screen max-w-7xl animate-in space-y-6 p-4 fade-in duration-500 sm:p-6 md:p-10">
      <div className="scanline" />
      
      <PageHeader
        eyebrow="Seguridad operativa"
        title="Auditoría de incidentes"
        description="Priorice, asigne y documente la resolución de novedades sin perder el historial."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleExportExcel} className="h-10 border-white/15 bg-white/[0.03] text-white hover:bg-white/10">
              <FileSpreadsheet /> Excel
            </Button>
            <Button variant="outline" size="sm" onClick={handleExportPdf} className="h-10 border-white/15 bg-white/[0.03] text-white hover:bg-white/10">
              <FileDown /> PDF
            </Button>
            <Dialog open={isOpen} onOpenChange={setIsOpen}>
              <DialogTrigger asChild>
                <Button className="h-10 bg-primary px-5 text-xs font-black uppercase text-black hover:bg-primary/90">
                  <CirclePlus className="stroke-[3px]" />
                  Nuevo reporte
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] border-white/10 bg-[#0c0c0c] text-white md:max-w-md">
                <DialogHeader>
                  <DialogTitle className="text-xl font-black uppercase tracking-tight">Reporte táctico</DialogTitle>
                  <DialogDescription className="text-xs text-white/50">
                    Registre la novedad para su evaluación y seguimiento.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-4 md:gap-5">
                  <div className="grid gap-2">
                    <Label htmlFor="type" className="text-[10px] font-black uppercase tracking-widest text-primary">Tipo de incidente</Label>
                    <Input id="type" placeholder="Ej: Acceso no autorizado" className="h-11 border-white/10 bg-black/35" value={type} onChange={(e) => setType(e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="location" className="text-[10px] font-black uppercase tracking-widest text-primary">Ubicación</Label>
                    <Input id="location" placeholder="Ej: Sector 4" className="h-11 border-white/10 bg-black/35" value={location} onChange={(e) => setLocation(e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="desc" className="text-[10px] font-black uppercase tracking-widest text-primary">Descripción</Label>
                    <Textarea id="desc" placeholder="Detalle los hechos..." className="min-h-[110px] border-white/10 bg-black/35" value={description} onChange={(e) => setDescription(e.target.value)} />
                  </div>
                </div>
                <DialogFooter>
                  <Button onClick={handleAnalyzeAndSave} className="h-11 w-full bg-primary font-black uppercase text-black">
                    <ShieldAlert /> Guardar incidente
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Abiertos" value={openCount} description="Incidentes que requieren atención o seguimiento." icon={AlertTriangle} tone={criticalOpenCount > 0 ? "danger" : "warning"} />
        <StatCard label="Críticos activos" value={criticalOpenCount} description="Casos de prioridad crítica aún no cerrados." icon={ShieldAlert} tone="danger" />
        <StatCard label="Cerrados" value={closedCount} description="Casos con resolución registrada." icon={CircleCheck} tone="success" />
      </div>

      {incidentsError ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-4 py-3">
          <p className="text-sm text-amber-100">No se pudieron actualizar los incidentes. Se conserva la última información disponible.</p>
          <Button variant="outline" size="sm" onClick={() => void reload(true)} className="border-amber-200/20 text-amber-100 hover:bg-amber-200/10">Reintentar</Button>
        </div>
      ) : null}

      <Card className="border-white/10 bg-[#0c0c0c] shadow-[0_20px_60px_rgba(0,0,0,0.25)]">
        <CardContent className="p-4">
          <div className="grid gap-3 md:grid-cols-[minmax(240px,1fr)_150px_150px_auto] md:items-center">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-white/35" />
              <Input
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Buscar tipo, ubicación, descripción o responsable"
                className="h-10 border-white/10 bg-white/[0.035] pl-9"
              />
              {searchTerm ? <button type="button" onClick={() => setSearchTerm("")} aria-label="Limpiar búsqueda" className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"><X className="size-4" /></button> : null}
            </div>
          <Select value={filterPriority} onValueChange={setFilterPriority}>
            <SelectTrigger className="h-10 w-full border-white/10 bg-white/[0.035] text-white">
              <SelectValue placeholder="Prioridad" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="TODOS">Todas</SelectItem>
              <SelectItem value="Critical">Critical</SelectItem>
              <SelectItem value="High">High</SelectItem>
              <SelectItem value="Medium">Medium</SelectItem>
              <SelectItem value="Low">Low</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="h-10 w-full border-white/10 bg-white/[0.035] text-white">
              <SelectValue placeholder="Estado" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="TODOS">Todos</SelectItem>
              <SelectItem value="Abierto">Abierto</SelectItem>
              <SelectItem value="En curso">En curso</SelectItem>
              <SelectItem value="Cerrado">Cerrado</SelectItem>
            </SelectContent>
          </Select>
            <p className="text-right text-[10px] font-bold uppercase tracking-wider text-white/35">
              {filteredIncidents.length} resultados
            </p>
          </div>
        </CardContent>
      </Card>

      <ConfirmDeleteDialog
        open={deleteId !== null}
        onOpenChange={(open) => !open && setDeleteId(null)}
        title="¿Eliminar incidente?"
        description="Se borrará este registro de incidentes. Esta acción no se puede deshacer."
        onConfirm={async () => { if (deleteId) await handleDelete(deleteId) }}
        isLoading={isDeleting}
      />

      <Dialog open={closingIncidentId !== null} onOpenChange={(open) => {
        if (!open && !isClosing) {
          setClosingIncidentId(null)
          setResolutionNote("")
        }
      }}>
        <DialogContent className="bg-[#0c0c0c] border-white/10 text-white w-[95vw] md:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-black uppercase italic tracking-tighter">Cerrar incidente</DialogTitle>
            <DialogDescription className="text-muted-foreground text-xs uppercase font-bold">
              Registre la acción aplicada antes de cerrar el caso.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="resolution-note" className="text-[10px] font-black uppercase tracking-widest text-primary">Resolución</Label>
            <Textarea
              id="resolution-note"
              value={resolutionNote}
              onChange={(event) => setResolutionNote(event.target.value)}
              placeholder="Ej.: Se aseguró el acceso y se notificó al responsable del puesto."
              className="bg-black/50 border-white/10 min-h-[120px]"
              disabled={isClosing}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setClosingIncidentId(null)} disabled={isClosing}>
              Cancelar
            </Button>
            <Button type="button" onClick={handleCloseIncident} disabled={isClosing} className="bg-primary text-black font-black uppercase text-xs">
              {isClosing ? <Loader2 className="w-4 h-4 animate-spin" /> : "Cerrar incidente"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={followUpIncidentId !== null} onOpenChange={(open) => {
        if (!open && !isSavingFollowUp) {
          setFollowUpIncidentId(null)
          setFollowUpNote("")
          setFollowUps([])
        }
      }}>
        <DialogContent className="bg-[#0c0c0c] border-white/10 text-white w-[95vw] md:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-xl font-black uppercase italic tracking-tighter">Seguimiento del incidente</DialogTitle>
            <DialogDescription className="text-muted-foreground text-xs uppercase font-bold">
              Bitácora operativa inmutable.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {isFollowUpsLoading ? (
              <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
            ) : followUps.length > 0 ? followUps.map((followUp) => (
              <div key={followUp.id} className="border border-white/10 bg-black/30 px-3 py-2.5">
                <p className="text-xs leading-5 text-white/90 whitespace-pre-wrap">{followUp.note}</p>
                <p className="mt-1 text-[9px] uppercase tracking-wide text-muted-foreground">
                  {formatIncidentDate(followUp.createdAt)} | {followUp.createdByName || followUp.createdByEmail || followUp.createdByUserId || "Operador"}
                </p>
              </div>
            )) : <p className="py-6 text-center text-[10px] uppercase tracking-widest text-muted-foreground">Sin seguimientos registrados.</p>}
          </div>
          {canManageIncidents ? (
            <div className="grid gap-2 border-t border-white/10 pt-4">
              <Label htmlFor="follow-up-note" className="text-[10px] font-black uppercase tracking-widest text-primary">Registrar seguimiento</Label>
              <Textarea
                id="follow-up-note"
                value={followUpNote}
                onChange={(event) => setFollowUpNote(event.target.value)}
                placeholder="Ej.: Se coordinó la visita técnica para corregir el hallazgo."
                className="bg-black/50 border-white/10 min-h-[100px]"
                disabled={isSavingFollowUp}
              />
              <Button type="button" onClick={handleAddFollowUp} disabled={isSavingFollowUp || isFollowUpsLoading} className="justify-self-end bg-primary text-black font-black uppercase text-xs">
                {isSavingFollowUp ? <Loader2 className="w-4 h-4 animate-spin" /> : "Registrar seguimiento"}
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Card className="overflow-hidden border-white/10 bg-[#0c0c0c] shadow-[0_20px_60px_rgba(0,0,0,0.25)]">
        <CardHeader className="border-b border-white/5 px-5 py-5">
          <CardTitle className="text-sm font-black uppercase tracking-wider text-white">
            Registro de incidentes
          </CardTitle>
          <CardDescription className="text-xs text-white/40">
            Seguimiento operativo, responsable, cierre y bitácora.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader className="border-none">
                <TableRow className="hover:bg-transparent border-none">
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4">FECHA</TableHead>
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4">TIPO / DESC</TableHead>
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4">NIVEL</TableHead>
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4">ESTADO</TableHead>
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4">RESPONSABLE</TableHead>
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4">CIERRE</TableHead>
                  <TableHead className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 py-4 px-4 text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableSkeleton rows={6} cols={7} />
                ) : visibleIncidents.length > 0 ? (
                  visibleIncidents.map((incident) => (
                    <TableRow key={incident.id} className="border-white/5 hover:bg-white/[0.02] h-20">
                      <TableCell className="text-[10px] font-mono text-white/70 px-4">
                        {formatIncidentDate(incident.time ?? incident.createdAt)}
                      </TableCell>
                      <TableCell className="px-4">
                        <div className="flex flex-col">
                          <span className="text-[10px] md:text-xs font-black uppercase text-white italic truncate max-w-[100px] md:max-w-none">{String(incident.incidentType)}</span>
                          <span className="text-[9px] text-muted-foreground line-clamp-1 max-w-[100px] md:max-w-none">{String(incident.description)}</span>
                        </div>
                      </TableCell>
                      <TableCell className="px-4">
                        <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded ${
                          incident.priorityLevel === 'Critical' ? 'bg-red-500 text-white' :
                          incident.priorityLevel === 'High' ? 'bg-orange-500 text-white' :
                          incident.priorityLevel === 'Medium' ? 'bg-yellow-500 text-black' :
                          'bg-blue-500 text-white'
                        }`}>
                          {String(incident.priorityLevel)}
                        </span>
                      </TableCell>
                      <TableCell className="px-4">
                        <Select value={String(incident.status ?? "Abierto")} onValueChange={(v) => handleStatusChange(incident.id, v)} disabled={!canManageIncidents || incident.status === "Cerrado"}>
                          <SelectTrigger className="h-8 w-[110px] border-white/10 bg-white/5 text-[9px] font-bold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Abierto">Abierto</SelectItem>
                            <SelectItem value="En curso">En curso</SelectItem>
                            <SelectItem value="Cerrado">Cerrado</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="px-4 min-w-[170px]">
                        <Select
                          value={incident.assignedToUserId || "UNASSIGNED"}
                          onValueChange={(value) => handleAssigneeChange(incident.id, value)}
                          disabled={!canManageIncidents || incident.status === "Cerrado"}
                        >
                          <SelectTrigger className="h-8 w-[160px] border-white/10 bg-white/5 text-[9px] font-bold">
                            <SelectValue placeholder="Sin asignar" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="UNASSIGNED">Sin asignar</SelectItem>
                            {incident.assignedToUserId && !assignees.some((assignee) => assignee.id === incident.assignedToUserId) ? (
                              <SelectItem value={incident.assignedToUserId} disabled>
                                {incident.assignedToName || incident.assignedToEmail || "Responsable histórico"}
                              </SelectItem>
                            ) : null}
                            {assignees.map((assignee) => (
                              <SelectItem key={assignee.id} value={assignee.id}>
                                {assignee.name || assignee.email}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="px-4 max-w-[180px]">
                        {incident.resolvedAt ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[9px] font-bold text-emerald-400">{formatIncidentDate(incident.resolvedAt)}</span>
                            <span className="text-[9px] text-white/70 line-clamp-2">{incident.resolutionNote || "Resolución no documentada"}</span>
                            <span className="text-[8px] text-muted-foreground truncate">{incident.resolvedByEmail || incident.resolvedByUserId || "—"}</span>
                          </div>
                        ) : <span className="text-[9px] text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right px-4">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-primary/80 hover:text-primary"
                          onClick={() => void openFollowUps(incident.id)}
                          title="Ver seguimiento"
                        >
                          <MessageSquarePlus className="w-4 h-4" />
                        </Button>
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="h-8 w-8 text-destructive/50 hover:text-destructive"
                          disabled={!canManageIncidents || (!isL4 && incident.status === "Cerrado")}
                          onClick={() => setDeleteId(incident.id)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow className="border-none hover:bg-transparent">
                    <TableCell colSpan={7}><EmptyState icon={ShieldAlert} title="No hay incidentes que coincidan" description="Pruebe otra búsqueda o ajuste los filtros de prioridad y estado." /></TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <div className="divide-y divide-white/5 md:hidden">
            {loading ? <div className="p-5"><TableSkeleton rows={3} cols={1} /></div> : visibleIncidents.length > 0 ? visibleIncidents.map((incident) => (
              <article key={incident.id} className="space-y-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-black uppercase text-white">{incident.incidentType || "Incidente"}</p>
                    <p className="mt-1 text-[10px] text-white/40">{formatIncidentDate(incident.time ?? incident.createdAt)} · {incident.location || "Sin ubicación"}</p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-[9px] font-black uppercase ${
                    incident.priorityLevel === "Critical" ? "bg-red-500/15 text-red-300" :
                    incident.priorityLevel === "High" ? "bg-orange-500/15 text-orange-300" :
                    incident.priorityLevel === "Medium" ? "bg-amber-500/15 text-amber-200" :
                    "bg-blue-500/15 text-blue-300"
                  }`}>{incident.priorityLevel || "Low"}</span>
                </div>
                <p className="line-clamp-3 text-xs leading-5 text-white/65">{incident.description || "Sin descripción."}</p>
                <div className="grid grid-cols-2 gap-2">
                  <Select value={String(incident.status ?? "Abierto")} onValueChange={(v) => handleStatusChange(incident.id, v)} disabled={!canManageIncidents || incident.status === "Cerrado"}>
                    <SelectTrigger className="h-9 border-white/10 bg-white/5 text-[10px]"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="Abierto">Abierto</SelectItem><SelectItem value="En curso">En curso</SelectItem><SelectItem value="Cerrado">Cerrado</SelectItem></SelectContent>
                  </Select>
                  <Button variant="outline" className="h-9 border-white/10 bg-white/5 text-[10px]" onClick={() => void openFollowUps(incident.id)}>
                    <MessageSquarePlus /> Seguimiento
                  </Button>
                </div>
                <div className="flex items-center justify-between text-[10px] text-white/40">
                  <span className="truncate">{incident.assignedToName || incident.assignedToEmail || "Sin responsable"}</span>
                  <Button variant="ghost" size="icon" className="size-8 text-red-300/60 hover:text-red-300" disabled={!canManageIncidents || (!isL4 && incident.status === "Cerrado")} onClick={() => setDeleteId(incident.id)} aria-label="Eliminar incidente"><Trash2 /></Button>
                </div>
              </article>
            )) : <EmptyState icon={ShieldAlert} title="No hay incidentes que coincidan" description="Pruebe otra búsqueda o ajuste los filtros de prioridad y estado." />}
          </div>
          {filteredIncidents.length > pageSize ? (
            <div className="flex items-center justify-between border-t border-white/5 px-5 py-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-white/35">Página {page} de {totalPages}</p>
              <div className="flex gap-2">
                <Button variant="outline" size="icon" className="size-9 border-white/10 bg-white/[0.03]" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page === 1} aria-label="Página anterior"><ChevronLeft /></Button>
                <Button variant="outline" size="icon" className="size-9 border-white/10 bg-white/[0.03]" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page === totalPages} aria-label="Página siguiente"><ChevronRight /></Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
