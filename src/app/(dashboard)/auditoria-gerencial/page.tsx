"use client"

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { BriefcaseBusiness } from "lucide-react"
import { PageHeader } from "@/components/layout/page-header"
import { EmptyState } from "@/components/layout/empty-state"

export default function AccountAuditPage() {
  return (
    <div className="mx-auto max-w-5xl animate-in space-y-6 p-4 fade-in duration-300 md:p-10">
      <PageHeader
        eyebrow="Gerencia"
        title="Auditoría de cuenta"
        description="Disponibilidad y próximos módulos de análisis gerencial."
      />
      <Card className="bg-[#0c0c0c] border-white/5">
        <CardContent>
          <EmptyState
            icon={BriefcaseBusiness}
            title="Auditoría temporalmente en pausa"
            description="Se incorporará nuevamente con una versión optimizada; el acceso continuará sujeto a permisos L3/L4."
          />
        </CardContent>
      </Card>
    </div>
  )
}
