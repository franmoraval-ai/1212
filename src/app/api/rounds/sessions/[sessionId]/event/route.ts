import { createHash } from "node:crypto"
import { NextResponse } from "next/server"
import { getAuthorizedRoundSession } from "@/lib/round-session-access"
import { getAuthenticatedActor } from "@/lib/server-auth"
import { haversineDistanceMeters, resolveRoundCheckpoint } from "@/lib/round-evidence"
import { validateAllowedPayloadFields } from "@/lib/api-payload"

function isUniqueViolation(error: { code?: string; message?: string } | null) {
  return error?.code === "23505" || String(error?.message ?? "").toLowerCase().includes("duplicate")
}

function normalizeNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function isValidCoordinate(lat: number | null, lng: number | null) {
  return lat != null && lng != null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

function isClosedSessionStatus(value: unknown) {
  const normalized = String(value ?? "").trim().toLowerCase()
  return normalized === "completed" || normalized === "partial" || normalized === "cancelled"
}

const ALLOWED_EVENT_TYPES = new Set(["checkpoint_match", "checkpoint_unmatched"])
const ROUND_SESSION_EVENT_FIELDS = new Set([
  "sessionId", "roundId", "checkpointId", "checkpointName", "eventType", "token",
  "lat", "lng", "accuracy", "distanceToTargetMeters", "insideGeofence", "fraudFlag",
  "capturedAt", "idempotencyKey",
])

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

    if (isClosedSessionStatus(sessionAccess.session.status)) {
      return NextResponse.json({ error: "La sesión ya está cerrada." }, { status: 409 })
    }

    const bodyRecord = (await request.json()) as Record<string, unknown>
    const fieldError = validateAllowedPayloadFields(bodyRecord, ROUND_SESSION_EVENT_FIELDS)
    if (fieldError) return NextResponse.json({ error: fieldError }, { status: 400 })
    const body = bodyRecord as {
      roundId?: string
      checkpointId?: string
      eventType?: string
      token?: string
      lat?: number
      lng?: number
      accuracy?: number
      idempotencyKey?: string
    }

    const roundId = String(body.roundId ?? "").trim()
    const checkpointId = String(body.checkpointId ?? "").trim()
    const eventType = String(body.eventType ?? "").trim()

    if (!roundId || !checkpointId || !eventType) {
      return NextResponse.json({ error: "roundId, checkpointId y eventType son obligatorios." }, { status: 400 })
    }

    if (!ALLOWED_EVENT_TYPES.has(eventType)) {
      return NextResponse.json({ error: "eventType invalido." }, { status: 400 })
    }

    if (roundId !== String(sessionAccess.session.round_id ?? "").trim()) {
      return NextResponse.json({ error: "La ronda no coincide con la sesión activa." }, { status: 400 })
    }

    const token = String(body.token ?? "").trim()
    const tokenHash = token ? createHash("sha256").update(token).digest("hex") : null
    const idempotencyKey = String(body.idempotencyKey ?? "").trim()
    if (idempotencyKey.length > 128) return NextResponse.json({ error: "idempotencyKey inválida." }, { status: 400 })
    const lat = normalizeNumber(body.lat)
    const lng = normalizeNumber(body.lng)
    const accuracy = normalizeNumber(body.accuracy)
    if (!isValidCoordinate(lat, lng) && (lat != null || lng != null)) {
      return NextResponse.json({ error: "Coordenadas GPS inválidas." }, { status: 400 })
    }

    if (idempotencyKey) {
      const { data: existing } = await admin
        .from("round_checkpoint_events")
        .select("round_id,checkpoint_id,event_type")
        .eq("session_id", cleanSessionId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle()
      if (existing) {
        if (
          String(existing.round_id ?? "") === roundId
          && String(existing.checkpoint_id ?? "") === checkpointId
          && String(existing.event_type ?? "") === eventType
        ) {
          return NextResponse.json({ ok: true, idempotent: true })
        }
        return NextResponse.json({ error: "La clave de idempotencia no coincide con el evento original." }, { status: 409 })
      }
    }

    const { data: round, error: roundError } = await admin
      .from("rounds")
      .select("id,checkpoints")
      .eq("id", roundId)
      .maybeSingle()
    if (roundError || !round?.id) {
      return NextResponse.json({ error: "No se pudo validar la definición de la ronda." }, { status: roundError ? 500 : 404 })
    }

    const resolvedCheckpoint = resolveRoundCheckpoint(round.checkpoints, checkpointId, token)
    if (!resolvedCheckpoint) {
      return NextResponse.json({ error: "El checkpoint no pertenece a esta ronda." }, { status: 400 })
    }
    if (eventType === "checkpoint_match" && !resolvedCheckpoint.tokenMatches) {
      return NextResponse.json({ error: "La credencial QR/NFC no corresponde al checkpoint." }, { status: 403 })
    }

    const targetHasCoordinates = Number.isFinite(resolvedCheckpoint.lat)
      && Number.isFinite(resolvedCheckpoint.lng)
      && Math.abs(resolvedCheckpoint.lat) <= 90
      && Math.abs(resolvedCheckpoint.lng) <= 180
    const distanceToTargetMeters = targetHasCoordinates && isValidCoordinate(lat, lng)
      ? Math.round(haversineDistanceMeters(
          { lat: lat as number, lng: lng as number },
          { lat: resolvedCheckpoint.lat, lng: resolvedCheckpoint.lng }
        ))
      : null
    const { data: securityConfig } = await admin
      .from("round_security_config")
      .select("geofence_radius_meters")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    const geofenceRadiusMeters = Math.max(20, Math.min(300, Number(securityConfig?.geofence_radius_meters ?? 50)))
    const insideGeofence = distanceToTargetMeters == null ? null : distanceToTargetMeters <= geofenceRadiusMeters
    const fraudFlag = targetHasCoordinates && distanceToTargetMeters != null && insideGeofence === false
      ? "outside_geofence"
      : null
    const capturedAt = new Date().toISOString()

    const payload = {
      session_id: cleanSessionId,
      round_id: roundId,
      checkpoint_id: resolvedCheckpoint.checkpointId,
      checkpoint_name: resolvedCheckpoint.checkpointName,
      event_type: eventType,
      token_hash: tokenHash,
      lat,
      lng,
      accuracy_meters: accuracy,
      distance_to_target_meters: distanceToTargetMeters,
      inside_geofence: insideGeofence,
      fraud_flag: fraudFlag,
      captured_at: capturedAt,
      idempotency_key: idempotencyKey || null,
    }

    const { error: insertError } = await admin.from("round_checkpoint_events").insert(payload)
    if (insertError && idempotencyKey && isUniqueViolation(insertError)) {
      const { data: existing } = await admin.from("round_checkpoint_events")
        .select("session_id,round_id,checkpoint_id,event_type,captured_at")
        .eq("session_id", cleanSessionId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle<{ session_id: string; round_id: string; checkpoint_id: string; event_type: string; captured_at: string }>()
      if (existing && existing.session_id === cleanSessionId && existing.round_id === roundId && existing.checkpoint_id === resolvedCheckpoint.checkpointId && existing.event_type === eventType) {
        return NextResponse.json({ ok: true, idempotent: true })
      }
      return NextResponse.json({ error: "La clave de idempotencia no coincide con el evento original." }, { status: 409 })
    }

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 })
    }

    const statusForSession = eventType === "checkpoint_unmatched" ? undefined : "in_progress"
    const locationPayload = lat != null && lng != null
      ? {
          lat,
          lng,
          accuracy,
          recorded_at: capturedAt,
        }
      : null

    const sessionUpdate: Record<string, unknown> = {
      last_scan_at: capturedAt,
      updated_at: new Date().toISOString(),
    }

    if (statusForSession) {
      sessionUpdate.status = statusForSession
    }
    if (locationPayload) {
      sessionUpdate.last_location = locationPayload
    }

    const { error: updateError } = await admin.from("round_sessions").update(sessionUpdate).eq("id", cleanSessionId)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado guardando evento de ronda." }, { status: 500 })
  }
}
