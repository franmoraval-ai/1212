import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Card, CardContent } from "@/components/ui/card"

type StatCardProps = {
  label: string
  value: ReactNode
  description: ReactNode
  icon: LucideIcon
  tone?: "neutral" | "warning" | "danger" | "success"
}

const toneClasses = {
  neutral: "border-white/10 bg-white/[0.035] text-white",
  warning: "border-amber-300/15 bg-amber-300/[0.055] text-amber-200",
  danger: "border-red-400/15 bg-red-400/[0.055] text-red-300",
  success: "border-emerald-400/15 bg-emerald-400/[0.055] text-emerald-300",
}

export function StatCard({ label, value, description, icon: Icon, tone = "neutral" }: StatCardProps) {
  return (
    <Card className={`shadow-[0_16px_45px_rgba(0,0,0,0.18)] ${toneClasses[tone]}`}>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-white/45">{label}</p>
            <p className="text-3xl font-black tabular-nums text-white">{value}</p>
          </div>
          <div className="rounded-lg border border-white/10 bg-black/25 p-2.5">
            <Icon className="size-5" aria-hidden="true" />
          </div>
        </div>
        <div className="mt-3 text-xs leading-5 text-white/55">{description}</div>
      </CardContent>
    </Card>
  )
}

