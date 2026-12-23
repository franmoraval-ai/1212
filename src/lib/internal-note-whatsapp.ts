type InternalNoteAlertInput = {
  postName: string
  category: string
  priority: string
  detail: string
}

function normalizeLabel(value: string, fallback: string) {
  const normalized = String(value ?? "").trim()
  return normalized || fallback
}

export function buildInternalNoteWhatsappMessage(input: InternalNoteAlertInput) {
  const postName = normalizeLabel(input.postName, "puesto sin identificar")
  const priority = normalizeLabel(input.priority, "media").toUpperCase()
  const detail = normalizeLabel(input.detail, "Sin detalle").slice(0, 240)
  const category = normalizeLabel(input.category, "otro").toLowerCase()

  if (category === "suministros") {
    return `Solicitud de SUMINISTROS en ${postName} (prioridad ${priority}). Requerimiento: ${detail}. Coordinar reposición y seguimiento en la app.`
  }

  if (category === "equipo") {
    return `Reporte de EQUIPO en ${postName} (prioridad ${priority}). Situación: ${detail}. Coordinar revisión, reparación o reemplazo en la app.`
  }

  if (category === "infraestructura") {
    return `Reporte de INFRAESTRUCTURA en ${postName} (prioridad ${priority}). Situación: ${detail}. Coordinar inspección y mantenimiento en la app.`
  }

  return `Novedad operativa en ${postName} (prioridad ${priority}). Detalle: ${detail}. Revisar y dar seguimiento en la app.`
}