import { describe, expect, it } from "vitest"
import { buildInternalNoteWhatsappMessage } from "@/lib/internal-note-whatsapp"

const baseInput = {
  postName: "Museo La Carreta",
  priority: "alta",
  detail: "Se requiere atención inmediata",
}

describe("buildInternalNoteWhatsappMessage", () => {
  it.each([
    ["suministros", "Solicitud de SUMINISTROS", "Coordinar reposición"],
    ["equipo", "Reporte de EQUIPO", "reparación o reemplazo"],
    ["infraestructura", "Reporte de INFRAESTRUCTURA", "inspección y mantenimiento"],
  ])("uses the %s operational format", (category, heading, action) => {
    const message = buildInternalNoteWhatsappMessage({ ...baseInput, category })

    expect(message).toContain(heading)
    expect(message).toContain(action)
    expect(message).toContain("Museo La Carreta")
    expect(message).toContain("prioridad ALTA")
  })

  it("uses a generic format for other categories", () => {
    const message = buildInternalNoteWhatsappMessage({ ...baseInput, category: "otro" })

    expect(message).toContain("Novedad operativa")
    expect(message).toContain("Revisar y dar seguimiento")
  })
})