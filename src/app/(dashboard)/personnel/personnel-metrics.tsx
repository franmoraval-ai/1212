import { Clock3, ShieldCheck, UserCheck, Users } from "lucide-react"
import { StatCard } from "@/components/layout/stat-card"

type PersonnelMetricsProps = {
  onlineCount: number
  onlineNames: string
  personnelCount: number
  l1Count: number
  workedHours: string
  averageHours: string
  workedDays: number
  completedShifts: number
  openShifts: number
  loading: boolean
}

export function PersonnelMetrics({
  onlineCount,
  onlineNames,
  personnelCount,
  l1Count,
  workedHours,
  averageHours,
  workedDays,
  completedShifts,
  openShifts,
  loading,
}: PersonnelMetricsProps) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="En línea ahora" value={onlineCount} description={onlineNames || "Sin usuarios conectados."} icon={UserCheck} tone="success" />
      <StatCard label="Equipo registrado" value={personnelCount} description={`${l1Count} oficiales L1 en el padrón.`} icon={Users} />
      <StatCard label="Horas L1 · 30 días" value={loading ? "..." : workedHours} description={`Promedio por oficial: ${averageHours}.`} icon={Clock3} tone="warning" />
      <StatCard label="Días laborados · 30 días" value={loading ? "..." : workedDays} description={`${completedShifts} turnos cerrados · ${openShifts} abiertos.`} icon={ShieldCheck} />
    </div>
  )
}

