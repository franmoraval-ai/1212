import { NextResponse } from "next/server"
import { getAuthenticatedActor, isDirector } from "@/lib/server-auth"
import { resolveStationReference } from "@/lib/stations"
import { isOfficerAuthorizedForStation } from "@/lib/station-officer-authorizations"
import { isStationProfilesSchemaMissing, loadStationProfileForStation } from "@/lib/station-profiles"
import { validateStationDevice } from "@/lib/station-devices"
import { loadActiveStationShift } from "@/lib/active-station-shift"
import { validateAllowedPayloadFields } from "@/lib/api-payload"
import { normalizeRoundCheckpointDefinitions } from "@/lib/round-evidence"

const ROUND_REPORT_COMPAT_COLUMNS = ["supervisor_name", "supervisor_id"] as const
const ROUND_REPORT_CREATE_FIELDS = new Set([
  "id", "round_id", "round_name", "post_name", "officer_id", "officer_name",
  "attendance_log_id", "station_device_id", "device_user_id",
  "started_at", "ended_at", "status", "checkpoints_total", "checkpoints_completed",
  "checkpoint_logs", "notes", "created_at", "supervisor_id", "supervisor_name",
])
const ROUND_REPORT_UPDATE_FIELDS = new Set([
  "id", "round_name", "post_name", "officer_name", "supervisor_name",
  "status", "notes",
])

function normalizeText(value: unknown) {
  return String(value ?? "").trim()
}

function hasCompatColumnError(message?: string) {
  const normalized = String(message ?? "").toLowerCase()
  return ROUND_REPORT_COMPAT_COLUMNS.some((column) => normalized.includes(column))
}

function stripCompatColumns<TRecord extends Record<string, unknown>>(row: TRecord) {
  const next = { ...row }
  for (const column of ROUND_REPORT_COMPAT_COLUMNS) {
    delete next[column]
  }
  return next
}

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const fieldError = validateAllowedPayloadFields(body, ROUND_REPORT_CREATE_FIELDS)
    if (fieldError) return NextResponse.json({ error: fieldError }, { status: 400 })
    const row: Record<string, unknown> = {
      ...body,
      officer_id: actor.uid,
    }
    if (row.status === undefined) row.status = "PARCIAL"
    if (!["COMPLETA", "PARCIAL"].includes(String(row.status ?? "").toUpperCase())) {
      return NextResponse.json({ error: "Estado de boleta inválido." }, { status: 400 })
    }
    for (const timestampField of ["started_at", "ended_at", "created_at"]) {
      if (timestampField in row && (!row[timestampField] || !Number.isFinite(Date.parse(String(row[timestampField]))))) {
        return NextResponse.json({ error: `${timestampField} debe ser una fecha válida.` }, { status: 400 })
      }
    }

    if (!normalizeText(row.round_name) || !normalizeText(row.post_name)) {
      return NextResponse.json({ error: "Nombre de ronda y puesto son obligatorios." }, { status: 400 })
    }

    if (Number(actor.roleLevel ?? 0) <= 1) {
      const requestedAttendanceLogId = normalizeText(row.attendance_log_id)
      const station = resolveStationReference({ assigned: actor.assigned, stationLabel: row.post_name })
      const authorization = await isOfficerAuthorizedForStation(admin, actor.userId, station)
      if (!authorization.ok) {
        return NextResponse.json({ error: "No se pudo validar el puesto para guardar la boleta." }, { status: authorization.source === "schema-missing" ? 503 : 500 })
      }
      if (!authorization.isAuthorized) {
        return NextResponse.json({ error: "La boleta no pertenece a un puesto autorizado para este dispositivo." }, { status: 403 })
      }

      const stationProfile = await loadStationProfileForStation(admin, station)
      if (!stationProfile.ok) {
        const schemaMissing = isStationProfilesSchemaMissing(String(stationProfile.error ?? ""))
        return NextResponse.json({ error: schemaMissing ? "Aplique la migración de puestos L1 antes de guardar boletas." : "No se pudo validar el puesto de la boleta." }, { status: schemaMissing ? 503 : 500 })
      }
      if (!stationProfile.record?.isEnabled || !stationProfile.record.catalogIsActive) {
        return NextResponse.json({ error: "El puesto no está habilitado para guardar boletas L1." }, { status: 403 })
      }

      const deviceValidation = await validateStationDevice(admin, request, stationProfile.record.operationCatalogId)
      if (!deviceValidation.ok || !deviceValidation.device) {
        return NextResponse.json({ error: deviceValidation.error }, { status: deviceValidation.status })
      }

      const activeShiftResult = await loadActiveStationShift(admin, station)
      if (activeShiftResult.error) return NextResponse.json({ error: "No se pudo validar el turno activo de la boleta." }, { status: 500 })
      if (!activeShiftResult.shift?.officerUserId) {
        return NextResponse.json({ error: "No hay un oficial en turno para guardar la boleta." }, { status: 409 })
      }
      if (!requestedAttendanceLogId) {
        return NextResponse.json({ error: "Falta identificar el turno activo de la boleta." }, { status: 400 })
      }
      if (requestedAttendanceLogId && requestedAttendanceLogId !== activeShiftResult.shift.id) {
        return NextResponse.json({ error: "El turno activo cambió antes de guardar la boleta. El registro pertenece al turno anterior." }, { status: 409 })
      }
      if (activeShiftResult.shift.stationDeviceId !== deviceValidation.device.id) {
        return NextResponse.json({ error: "El turno activo pertenece a otro dispositivo." }, { status: 403 })
      }

      row.officer_id = activeShiftResult.shift.officerUserId
      row.officer_name = activeShiftResult.shift.officerName
      row.attendance_log_id = activeShiftResult.shift.id
      row.station_device_id = deviceValidation.device.id
      row.device_user_id = actor.uid

      const { data: session, error: sessionError } = await admin
        .from("round_sessions")
        .select("id,started_at,round_id,officer_id,attendance_log_id")
        .eq("attendance_log_id", activeShiftResult.shift.id)
        .eq("round_id", normalizeText(row.round_id))
        .eq("officer_id", activeShiftResult.shift.officerUserId)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      if (sessionError || !session?.id) {
        return NextResponse.json({ error: "No se encontró la sesión de ronda asociada al turno." }, { status: sessionError ? 500 : 409 })
      }

      const { data: events, error: eventsError } = await admin
        .from("round_checkpoint_events")
        .select("checkpoint_id,checkpoint_name,event_type,lat,lng,accuracy_meters,distance_to_target_meters,inside_geofence,fraud_flag,captured_at")
        .eq("session_id", String(session.id))
        .order("captured_at", { ascending: true })
      if (eventsError) {
        return NextResponse.json({ error: "No se pudo validar la evidencia de la sesión." }, { status: 500 })
      }

      const matchedCheckpointIds = new Set(
        (events ?? [])
          .filter((event: { event_type?: string | null }) => event.event_type === "checkpoint_match")
          .map((event: { checkpoint_id?: string | null }) => String(event.checkpoint_id ?? "").trim())
          .filter(Boolean)
      )
      const { data: canonicalRound, error: canonicalRoundError } = await admin
        .from("rounds")
        .select("id,name,post,checkpoints")
        .eq("id", String(session.round_id ?? ""))
        .maybeSingle()
      if (canonicalRoundError || !canonicalRound?.id) {
        return NextResponse.json({ error: "No se pudo validar la definición de la ronda." }, { status: canonicalRoundError ? 500 : 404 })
      }

      const eventRows = Array.isArray(events) ? events : []
      const canonicalTotal = normalizeRoundCheckpointDefinitions(canonicalRound.checkpoints).length
      row.round_name = normalizeText(canonicalRound.name) || normalizeText(row.round_name)
      row.post_name = normalizeText(canonicalRound.post) || normalizeText(row.post_name)
      row.checkpoints_total = canonicalTotal
      row.checkpoints_completed = matchedCheckpointIds.size
      row.status = canonicalTotal > 0 && matchedCheckpointIds.size >= canonicalTotal
        ? "COMPLETA"
        : "PARCIAL"
      row.started_at = session.started_at
      row.ended_at = eventRows.length > 0
        ? String(eventRows[eventRows.length - 1]?.captured_at ?? new Date().toISOString())
        : new Date().toISOString()
      row.created_at = new Date().toISOString()
      row.checkpoint_logs = {
        source: "server",
        events: eventRows,
      }
    }

    let { error: insertError } = await admin.from("round_reports").insert(row)
    let warning: string | null = null

    if (insertError && hasCompatColumnError(insertError.message)) {
      const fallback = await admin.from("round_reports").insert(stripCompatColumns(row))
      insertError = fallback.error
      if (!insertError) {
        warning = "La boleta se guardó sin supervisor_name/supervisor_id porque esas columnas aún no existen en la base."
      }
    }

    if (insertError) {
      return NextResponse.json({ error: String(insertError.message ?? "No se pudo guardar la boleta.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true, warning })
  } catch {
    return NextResponse.json({ error: "Error inesperado guardando boleta." }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo L4 puede administrar boletas de ronda." }, { status: 403 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const fieldError = validateAllowedPayloadFields(body, ROUND_REPORT_UPDATE_FIELDS)
    if (fieldError) return NextResponse.json({ error: fieldError }, { status: 400 })
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const payload = { ...body }
    delete payload.id
    if (Object.keys(payload).length === 0) {
      return NextResponse.json({ error: "No hay cambios para aplicar." }, { status: 400 })
    }

    let { error: updateError } = await admin.from("round_reports").update(payload).eq("id", id)
    let warning: string | null = null

    if (updateError && hasCompatColumnError(updateError.message)) {
      const fallback = await admin.from("round_reports").update(stripCompatColumns(payload)).eq("id", id)
      updateError = fallback.error
      if (!updateError) {
        warning = "La boleta se actualizó sin supervisor_name/supervisor_id porque esas columnas aún no existen en la base."
      }
    }

    if (updateError) {
      return NextResponse.json({ error: String(updateError.message ?? "No se pudo actualizar la boleta.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true, warning })
  } catch {
    return NextResponse.json({ error: "Error inesperado actualizando boleta." }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo L4 puede administrar boletas de ronda." }, { status: 403 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const fieldError = validateAllowedPayloadFields(body, new Set(["id"]))
    if (fieldError) return NextResponse.json({ error: fieldError }, { status: 400 })
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const { error: deleteError } = await admin.from("round_reports").delete().eq("id", id)
    if (deleteError) {
      return NextResponse.json({ error: String(deleteError.message ?? "No se pudo eliminar la boleta.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado eliminando boleta." }, { status: 500 })
  }
}
