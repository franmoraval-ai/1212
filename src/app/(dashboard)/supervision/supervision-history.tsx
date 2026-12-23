"use client"

import { memo } from "react"
import { ClipboardCheck, Eye, FileDown, FileSpreadsheet, Loader2, MessageCircle, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { getSupervisionReportCode, getSupervisionStatusLabel } from "./supervision-helpers"
import { EmptyState } from "@/components/layout/empty-state"

type Report = Record<string, unknown>

type SupervisionHistoryProps = {
  reports: Report[]
  totalReports: number
  reportsLoading: boolean
  loadingMoreReports: boolean
  loadingDetailId: string | null
  canLoadMoreReports: boolean
  canSendWhatsapp: boolean
  canEditStatusNotes: boolean
  canEditRecords: boolean
  formatDate: (value: unknown) => string
  onOpen: (report: Report) => void
  onExportExcel: (report: Report) => void
  onExportPdf: (report: Report) => void
  onWhatsapp: (report: Report) => void
  onEdit: (report: Report) => void
  onDelete: (id: string) => void
  onLoadMore: () => void
}

function StatusBadge({ value }: { value: unknown }) {
  const label = getSupervisionStatusLabel(value)
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-sm text-[8px] font-black uppercase ${
      label === "CON NOVEDAD" ? "bg-red-500/10 text-red-500" : "bg-green-500/10 text-green-500"
    }`}>
      {label}
    </span>
  )
}

export const SupervisionHistory = memo(function SupervisionHistory({
  reports,
  totalReports,
  reportsLoading,
  loadingMoreReports,
  loadingDetailId,
  canLoadMoreReports,
  canSendWhatsapp,
  canEditStatusNotes,
  canEditRecords,
  formatDate,
  onOpen,
  onExportExcel,
  onExportPdf,
  onWhatsapp,
  onEdit,
  onDelete,
  onLoadMore,
}: SupervisionHistoryProps) {
  const actions = (report: Report, compact = false) => {
    const id = String(report.id ?? "")
    return (
      <div className={`flex items-center ${compact ? "gap-2 pt-1" : "justify-center gap-2"}`}>
        <Button
          onClick={() => onOpen(report)}
          size="sm"
          variant="outline"
          disabled={loadingDetailId === id}
          className={`h-8 border-white/20 text-white hover:bg-white/10 disabled:opacity-60 ${compact ? "flex-1" : ""}`}
        >
          {loadingDetailId === id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Eye className="w-3.5 h-3.5 mr-1" />} Ver
        </Button>
        <Button onClick={() => onExportExcel(report)} size="sm" variant="outline" className="h-8 border-white/20 text-white hover:bg-white/10">
          <FileSpreadsheet className="w-3.5 h-3.5" />
        </Button>
        <Button onClick={() => onExportPdf(report)} size="sm" variant="outline" className="h-8 border-white/20 text-white hover:bg-white/10">
          <FileDown className="w-3.5 h-3.5" />
        </Button>
        {canSendWhatsapp ? (
          <Button
            onClick={() => onWhatsapp(report)}
            size="sm"
            variant="outline"
            title="Enviar boleta por WhatsApp"
            aria-label="Enviar boleta por WhatsApp"
            className="h-8 border-emerald-400/30 text-emerald-300 hover:bg-emerald-400/10"
          >
            <MessageCircle className="w-3.5 h-3.5" />
          </Button>
        ) : null}
        {canEditStatusNotes ? (
          <Button onClick={() => onEdit(report)} size="sm" variant="outline" className="h-8 border-white/20 text-amber-200 hover:bg-white/10">
            Editar
          </Button>
        ) : null}
        {compact && canEditRecords ? (
          <Button onClick={() => onDelete(id)} size="icon" variant="ghost" className="h-8 w-8 text-white/20 hover:text-destructive">
            <Trash2 className="w-4 h-4" />
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <Card className="bg-[#0c0c0c] border-white/5 shadow-xl overflow-hidden">
      <CardHeader className="border-b border-white/5 px-6">
        <CardTitle className="text-sm font-black uppercase tracking-wider text-white">Historial de revisiones</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="md:hidden p-4 space-y-3">
          {reportsLoading ? (
            <div className="py-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></div>
          ) : reports.length > 0 ? reports.map((report) => (
            <div key={String(report.id ?? "")} className="space-y-3 rounded-xl border border-white/10 bg-white/[0.025] p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-mono text-white/60">{formatDate(report.createdAt)}</p>
                <StatusBadge value={report.status} />
              </div>
              <p className="text-sm font-black uppercase text-white">{String(report.officerName)}</p>
              <p className="text-[10px] text-white/70 uppercase">{String(report.reviewPost)}</p>
              <p className="text-[10px] text-white/60">Arma: {String(report.weaponModel || "N/A")}</p>
              <p className="text-[9px] text-white/50 uppercase">CED: {String(report.idNumber || "—")} | TEL: {String(report.officerPhone || "—")}</p>
              {actions(report, true)}
            </div>
          )) : (
            <EmptyState icon={ClipboardCheck} title="Sin revisiones que coincidan" description="Ajuste la búsqueda o el estado para encontrar otro registro." />
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-white/[0.02] border-b border-white/5">
              <tr>
                <th className="px-6 py-4 text-[9px] font-black uppercase text-muted-foreground tracking-widest">Fecha</th>
                <th className="px-6 py-4 text-[9px] font-black uppercase text-muted-foreground tracking-widest">Oficial / Puesto</th>
                <th className="px-6 py-4 text-[9px] font-black uppercase text-muted-foreground tracking-widest">Arma</th>
                <th className="px-6 py-4 text-[9px] font-black uppercase text-muted-foreground tracking-widest text-center">Estatus</th>
                <th className="px-6 py-4 text-[9px] font-black uppercase text-muted-foreground tracking-widest text-center">Detalle</th>
                <th className="px-6 py-4 text-right"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {reportsLoading ? (
                <tr><td colSpan={6} className="py-20 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" /></td></tr>
              ) : reports.length > 0 ? reports.map((report) => (
                <tr key={String(report.id ?? "")} className="hover:bg-white/[0.01] transition-colors border-b border-white/5">
                  <td className="px-6 py-4 text-[10px] text-white/50 font-mono">{formatDate(report.createdAt)}</td>
                  <td className="px-6 py-4">
                    <div className="flex flex-col">
                      <span className="text-[11px] font-black text-white uppercase">{String(report.officerName)}</span>
                      <span className="text-[9px] text-primary/80 font-black uppercase">{getSupervisionReportCode(report)}</span>
                      <span className="text-[9px] text-muted-foreground font-bold uppercase">{String(report.reviewPost)}</span>
                      <span className="text-[9px] text-white/50 font-bold uppercase">CED: {String(report.idNumber || "—")} | TEL: {String(report.officerPhone || "—")}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-[10px] font-bold text-white/70">{String(report.weaponModel || "N/A")}</td>
                  <td className="px-6 py-4 text-center"><StatusBadge value={report.status} /></td>
                  <td className="px-6 py-4 text-center">{actions(report)}</td>
                  <td className="px-6 py-4 text-right">
                    {canEditRecords ? (
                      <Button onClick={() => onDelete(String(report.id ?? ""))} size="icon" variant="ghost" className="h-8 w-8 text-white/20 hover:text-destructive">
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              )) : (
                <tr><td colSpan={6}><EmptyState icon={ClipboardCheck} title="Sin revisiones que coincidan" description="Ajuste la búsqueda o el estado para encontrar otro registro." /></td></tr>
              )}
            </tbody>
          </table>
        </div>

        {!reportsLoading && totalReports > 0 ? (
          <div className="flex flex-col items-center gap-2 border-t border-white/5 p-4">
            <p className="text-[9px] font-bold uppercase text-white/40">Mostrando {reports.length} de {totalReports} registros cargados</p>
            {canLoadMoreReports ? (
              <Button type="button" variant="outline" size="sm" onClick={onLoadMore} disabled={loadingMoreReports} className="border-white/20 text-white hover:bg-white/10">
                {loadingMoreReports ? "Cargando..." : "Cargar más"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
})
