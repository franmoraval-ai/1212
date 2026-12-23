import { NextResponse } from "next/server"
import { resolveStationReference } from "@/lib/stations"
import { isOfficerAuthorizedForStation } from "@/lib/station-officer-authorizations"
import { isStationProfilesSchemaMissing, loadStationProfileForStation } from "@/lib/station-profiles"
import { getAuthenticatedActor } from "@/lib/server-auth"
import { validateStationDevice, type StationDeviceRecord } from "@/lib/station-devices"
import { loadActiveStationShift, type ActiveStationShift } from "@/lib/active-station-shift"
import { normalizeRoundCheckpointDefinitions } from "@/lib/round-evidence"
import { validateAllowedPayloadFields } from "@/lib/api-payload"

const ROUND_SESSION_START_FIELDS = new Set([
  "localSessionId", "roundId", "roundName", "postName", "attendanceLogId", "officerId",
  "officerName", "supervisorId", "startedAt", "expectedEndAt",
  "checkpointsTotal", "idempotencyKey",
])

function isActiveRoundStatus(value: unknown) {
  const normalized = String(value ?? "").trim().toLowerCase()
  return normalized === "activa" || normalized === "active"
}

function isUniqueViolation(error: { code?: string; message?: string } | null) {
  return error?.code === "23505" || String(error?.message ?? "").toLowerCase().includes("duplicate")
}

function isSameInstant(left: string | null, right: string) {
  const leftTime = Date.parse(left ?? "")
  const rightTime = Date.parse(right)
  return Number.isFinite(leftTime) && leftTime === rightTime
}

export async function POST(request: Request) {
  try {
    const { admin, actor, error, status } = await getAuthenticatedActor(request)
    if (!admin || !actor) {
      return NextResponse.json({ error: error ?? "No autenticado." }, { status })
    }

    const bodyRecord = (await request.json()) as Record<string, unknown>
    const fieldError = validateAllowedPayloadFields(bodyRecord, ROUND_SESSION_START_FIELDS)
    if (fieldError) return NextResponse.json({ error: fieldError }, { status: 400 })
    const body = bodyRecord as {
      roundId?: string
      roundName?: string
      postName?: string
      attendanceLogId?: string | null
      officerId?: string
      officerName?: string
      supervisorId?: string
      startedAt?: string
      expectedEndAt?: string | null
      checkpointsTotal?: number
      idempotencyKey?: string
    }

    const roundId = String(body.roundId ?? "").trim()
    if (!roundId) {
      return NextResponse.json({ error: "roundId es obligatorio." }, { status: 400 })
    }

    const { data: round, error: roundError } = await admin
      .from("rounds")
      .select("id, name, post, status, checkpoints")
      .eq("id", roundId)
      .limit(1)
      .maybeSingle<{ id: string; name: string | null; post: string | null; status: string | null; checkpoints?: unknown }>()

    if (roundError) {
      return NextResponse.json({ error: "No se pudo validar la ronda." }, { status: 500 })
    }

    if (!round?.id) {
      return NextResponse.json({ error: "Ronda no encontrada." }, { status: 404 })
    }

    if (!isActiveRoundStatus(round.status)) {
      return NextResponse.json({ error: "La ronda no esta activa." }, { status: 409 })
    }

    let activeShift: ActiveStationShift | null = null
    let stationDevice: StationDeviceRecord | null = null
    if (Number(actor.roleLevel ?? 0) <= 1) {
      const station = resolveStationReference({ assigned: actor.assigned, stationLabel: round.post ?? body.postName ?? "" })
      const authorization = await isOfficerAuthorizedForStation(admin, actor.userId, station)
      if (!authorization.ok) {
        if (authorization.source === "schema-missing") {
          return NextResponse.json({ error: "Aplique la migración supabase/add_station_officer_authorizations.sql antes de operar rondas L1 por puesto." }, { status: 503 })
        }
        return NextResponse.json({ error: "No se pudo validar autorización del oficial para la ronda." }, { status: 500 })
      }

      if (!authorization.isAuthorized) {
        return NextResponse.json({ error: "La ronda no pertenece a un puesto autorizado para este oficial." }, { status: 403 })
      }

      const stationProfile = await loadStationProfileForStation(admin, station)
      if (!stationProfile.ok) {
        if (isStationProfilesSchemaMissing(String(stationProfile.error ?? ""))) {
          return NextResponse.json({ error: "Aplique la migración supabase/add_station_profiles.sql antes de operar rondas L1 por puesto." }, { status: 503 })
        }
        return NextResponse.json({ error: "No se pudo validar el registro operativo del puesto para la ronda." }, { status: 500 })
      }

      if (!stationProfile.record || !stationProfile.record.catalogIsActive || !stationProfile.record.isEnabled) {
        return NextResponse.json({ error: "El puesto de esta ronda no está habilitado en L1 operativo." }, { status: 403 })
      }

      const deviceValidation = await validateStationDevice(admin, request, stationProfile.record.operationCatalogId)
      if (!deviceValidation.ok || !deviceValidation.device) {
        return NextResponse.json({ error: deviceValidation.error }, { status: deviceValidation.status })
      }
      stationDevice = deviceValidation.device

      const activeShiftResult = await loadActiveStationShift(admin, station)
      if (activeShiftResult.error) {
        return NextResponse.json({ error: "No se pudo validar el turno activo antes de iniciar la ronda." }, { status: 500 })
      }
      if (!activeShiftResult.shift?.officerUserId) {
        return NextResponse.json({ error: "Abra el turno del oficial antes de iniciar la ronda." }, { status: 409 })
      }
      const requestedAttendanceLogId = String(body.attendanceLogId ?? "").trim()
      if (!requestedAttendanceLogId) {
        return NextResponse.json({ error: "Falta identificar el turno activo para iniciar la ronda." }, { status: 400 })
      }
      if (requestedAttendanceLogId && requestedAttendanceLogId !== activeShiftResult.shift.id) {
        return NextResponse.json({ error: "El turno activo cambió antes de iniciar la ronda. Refresque el puesto." }, { status: 409 })
      }
      if (activeShiftResult.shift.stationDeviceId !== stationDevice.id) {
        return NextResponse.json({ error: "El turno activo no fue abierto desde este celular. Realice el relevo en el dispositivo autorizado." }, { status: 403 })
      }
      activeShift = activeShiftResult.shift
    }

    const requestedStartedAt = String(body.startedAt ?? "").trim()
    if (requestedStartedAt && !Number.isFinite(Date.parse(requestedStartedAt))) {
      return NextResponse.json({ error: "startedAt debe ser una fecha válida." }, { status: 400 })
    }
    const startedAt = requestedStartedAt || new Date().toISOString()
    const checkpointsTotal = normalizeRoundCheckpointDefinitions(round.checkpoints).length
    const idempotencyKey = String(body.idempotencyKey ?? "").trim()
    if (idempotencyKey.length > 128) return NextResponse.json({ error: "idempotencyKey inválida." }, { status: 400 })

    const effectiveOfficerId = activeShift?.officerUserId || actor.uid
    const effectiveOfficerName = activeShift?.officerName || String(actor.firstName ?? actor.email).trim() || actor.email

    const findLegacySession = async () => admin
      .from("round_sessions")
      .select("id")
      .eq("round_id", roundId)
      .eq("officer_id", effectiveOfficerId)
      .eq("started_at", startedAt)
      .limit(1)
      .maybeSingle<{ id: string }>()

    if (!idempotencyKey) {
      const { data: existingSession, error: existingSessionError } = await findLegacySession()
      if (existingSessionError) return NextResponse.json({ error: "No se pudo validar duplicados de sesión." }, { status: 500 })
      if (existingSession?.id) return NextResponse.json({ ok: true, sessionId: existingSession.id })
    }

    const payload = {
      round_id: roundId,
      round_name: String(round.name ?? "").trim() || null,
      post_name: String(round.post ?? "").trim() || null,
      officer_id: effectiveOfficerId,
      officer_name: effectiveOfficerName,
      supervisor_id: null,
      attendance_log_id: activeShift?.id ?? null,
      station_device_id: stationDevice?.id ?? null,
      device_user_id: actor.uid,
      status: "in_progress",
      started_at: startedAt,
      expected_end_at: String(body.expectedEndAt ?? "").trim() || null,
      checkpoints_total: checkpointsTotal,
      checkpoints_completed: 0,
      last_scan_at: startedAt,
      updated_at: new Date().toISOString(),
      idempotency_key: idempotencyKey || null,
    }

    const { data: inserted, error: insertError } = await admin
      .from("round_sessions")
      .insert(payload)
      .select("id")
      .single()

    if (insertError && idempotencyKey && isUniqueViolation(insertError)) {
      const { data: existing } = await admin.from("round_sessions")
        .select("id,round_id,officer_id,started_at,checkpoints_total")
        .eq("officer_id", effectiveOfficerId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle<{ id: string; round_id: string; officer_id: string; started_at: string | null; checkpoints_total: number | null }>()
      if (existing?.id && existing.round_id === roundId && existing.officer_id === effectiveOfficerId && isSameInstant(existing.started_at, startedAt) && Number(existing.checkpoints_total ?? 0) === Number(payload.checkpoints_total)) {
        return NextResponse.json({ ok: true, sessionId: existing.id, idempotent: true })
      }
      return NextResponse.json({ error: "La clave de idempotencia no coincide con la sesión original." }, { status: 409 })
    }

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true, sessionId: inserted?.id })
  } catch {
    return NextResponse.json({ error: "Error inesperado iniciando sesion de ronda." }, { status: 500 })
  }
}
