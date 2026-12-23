import { NextResponse } from "next/server"
import { getAuthorizedRoundSession } from "@/lib/round-session-access"
import { getAuthenticatedActor } from "@/lib/server-auth"
import { normalizeRoundCheckpointDefinitions } from "@/lib/round-evidence"
import { validateAllowedPayloadFields } from "@/lib/api-payload"

const ROUND_SESSION_FINISH_FIELDS = new Set([
  "sessionId", "endedAt", "status", "checkpointsCompleted", "checkpointsTotal",
  "notes", "reportId",
])

function normalizeFinishStatus(value: unknown) {
  const normalized = String(value ?? "").trim().toLowerCase()
  if (normalized === "completed" || normalized === "completa") return "completed"
  if (normalized === "partial" || normalized === "parcial") return "partial"
  if (normalized === "cancelled" || normalized === "cancelada") return "cancelled"
  return null
}

export async function POST(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  try {
    const { admin, actor, error, status } = await getAuthenticatedActor(request)
    if (!admin || !actor) {
      return NextResponse.json({ error: error ?? "No autenticado." }, { status })
    }

    const { sessionId } = await context.params
    const cleanSessionId = String(sessionId ?? "").trim()
    if (!cleanSessionId) {
      return NextResponse.json({ error: "sessionId es obligatorio." }, { status: 400 })
    }

    const sessionAccess = await getAuthorizedRoundSession(admin, cleanSessionId, actor)
    if (!sessionAccess.session) {
      return NextResponse.json({ error: sessionAccess.error }, { status: sessionAccess.status })
    }

    const bodyRecord = (await request.json()) as Record<string, unknown>
    const fieldError = validateAllowedPayloadFields(bodyRecord, ROUND_SESSION_FINISH_FIELDS)
    if (fieldError) return NextResponse.json({ error: fieldError }, { status: 400 })
    const body = bodyRecord as {
      notes?: string | null
      reportId?: string | null
      status?: string
    }

    const endedAt = new Date().toISOString()
    const nextStatus = normalizeFinishStatus(body.status ?? "completed")

    if (!nextStatus) {
      return NextResponse.json({ error: "status invalido." }, { status: 400 })
    }

    const { data: round, error: roundError } = await admin
      .from("rounds")
      .select("id,checkpoints")
      .eq("id", String(sessionAccess.session.round_id ?? ""))
      .maybeSingle()
    if (roundError || !round?.id) {
      return NextResponse.json({ error: "No se pudo validar la ronda al cerrar la sesión." }, { status: roundError ? 500 : 404 })
    }
    const checkpointsTotal = normalizeRoundCheckpointDefinitions(round.checkpoints).length

    const { data: matchedEvents, error: eventsError } = await admin
      .from("round_checkpoint_events")
      .select("checkpoint_id,event_type")
      .eq("session_id", cleanSessionId)
      .eq("event_type", "checkpoint_match")
    if (eventsError) {
      return NextResponse.json({ error: "No se pudieron calcular los checkpoints completados." }, { status: 500 })
    }
    const checkpointsCompleted = new Set(
      (matchedEvents ?? []).map((event) => String(event.checkpoint_id ?? "").trim()).filter(Boolean)
    ).size
    const derivedStatus = nextStatus === "cancelled"
      ? "cancelled"
      : checkpointsTotal > 0 && checkpointsCompleted >= checkpointsTotal
        ? "completed"
        : "partial"

    const updatePayload = {
      ended_at: endedAt,
      status: derivedStatus,
      checkpoints_completed: checkpointsCompleted,
      checkpoints_total: checkpointsTotal,
      updated_at: new Date().toISOString(),
      last_scan_at: endedAt,
      fraud_score: null,
      last_location: null,
      post_name: undefined,
      round_name: undefined,
      supervisor_id: undefined,
    } as Record<string, unknown>

    const cleanNotes = String(body.notes ?? "").trim()
    const cleanReportId = String(body.reportId ?? "").trim()

    if (cleanNotes || cleanReportId) {
      updatePayload.last_location = {
        report_id: cleanReportId || null,
        notes: cleanNotes || null,
        ended_at: endedAt,
      }
    }

    const { error: updateError } = await admin
      .from("round_sessions")
      .update(updatePayload)
      .eq("id", cleanSessionId)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado cerrando sesion de ronda." }, { status: 500 })
  }
}
