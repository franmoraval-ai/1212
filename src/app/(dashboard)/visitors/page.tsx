"use client"

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { UserX2 } from "lucide-react"
import { PageHeader } from "@/components/layout/page-header"
import { EmptyState } from "@/components/layout/empty-state"

export default function VisitorsPage() {
  return (
    <div className="mx-auto max-w-5xl animate-in space-y-6 p-4 fade-in duration-300 md:p-10">
      <PageHeader
        eyebrow="Control de acceso"
        title="Registro de visitantes"
        description="Estado del módulo y disponibilidad operativa."
      />
      <Card className="bg-[#0c0c0c] border-white/5">
        <CardContent>
          <EmptyState
            icon={UserX2}
            title="Registro temporalmente en pausa"
            description="El módulo volverá cuando se reactive el servicio completo de visitantes. La navegación y permisos se conservan."
          />
        </CardContent>
      </Card>
    </div>
  )
}
