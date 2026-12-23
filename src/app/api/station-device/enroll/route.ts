import { NextResponse } from "next/server"
import { getAdminClient, getAuthenticatedActor, isDirector } from "@/lib/server-auth"
import { isOfficerAuthorizedForStation } from "@/lib/station-officer-authorizations"
import { resolveStationReference } from "@/lib/stations"
import {
  createStationDeviceEnrollmentToken,
  hashStationDeviceEnrollmentToken,
  STATION_DEVICE_ENROLLMENT_TTL_MS,
} from "@/lib/station-devices"

type EnrollmentRow = {
  id: string
  expires_at: string
}

export async function GET(request: Request) {
  const token = String(new URL(request.url).searchParams.get("token") ?? "").trim()
  if (!token) return NextResponse.json({ error: "Falta token de vinculación." }, { status: 400 })

  const { admin } = getAdminClient()
  if (!admin) return NextResponse.json({ error: "No se pudo validar la invitación." }, { status: 500 })

  const { data, error: lookupError } = await admin
    .from("station_device_enrollments")
    .select("id,operation_catalog_id,officer_user_id,device_label,expires_at,consumed_at,operation_catalog:operation_catalog_id(operation_name,client_name),officer:officer_user_id(email,first_name)")
    .eq("token_hash", hashStationDeviceEnrollmentToken(token))
    .maybeSingle()
  if (lookupError) return NextResponse.json({ error: "Invitación no disponible." }, { status: 404 })
  if (!data?.id || data.consumed_at || Date.parse(String(data.expires_at)) <= Date.now()) {
    return NextResponse.json({ error: "La invitación venció o ya fue utilizada." }, { status: 410 })
  }

  const operation = Array.isArray(data.operation_catalog) ? data.operation_catalog[0] : data.operation_catalog
  const officer = Array.isArray(data.officer) ? data.officer[0] : data.officer
  return NextResponse.json({
    enrollment: {
      operationName: String(operation?.operation_name ?? ""),
      postName: String(operation?.client_name ?? ""),
      deviceLabel: String(data.device_label ?? ""),
      officerName: String(officer?.first_name ?? officer?.email ?? ""),
      officerEmail: String(officer?.email ?? ""),
      expiresAt: String(data.expires_at),
    },
  })
}

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  if (!isDirector(actor)) return NextResponse.json({ error: "Solo L4 puede generar invitaciones de celular." }, { status: 403 })

  const body = (await request.json().catch(() => ({}))) as {
    operationCatalogId?: string
    officerUserId?: string
    deviceLabel?: string
  }
  const operationCatalogId = String(body.operationCatalogId ?? "").trim()
  const officerUserId = String(body.officerUserId ?? "").trim()
  const deviceLabel = String(body.deviceLabel ?? "").trim()
  if (!operationCatalogId || !officerUserId || !deviceLabel) {
    return NextResponse.json({ error: "Seleccione puesto, cuenta L1 y etiqueta del celular." }, { status: 400 })
  }

  const { data: operation, error: operationError } = await admin
    .from("operation_catalog")
    .select("id,operation_name,client_name,is_active")
    .eq("id", operationCatalogId)
    .maybeSingle()
  if (operationError || !operation?.id) return NextResponse.json({ error: "Puesto no encontrado." }, { status: 404 })
  if (operation.is_active === false) return NextResponse.json({ error: "El puesto está inactivo." }, { status: 409 })

  const authorization = await isOfficerAuthorizedForStation(
    admin,
    officerUserId,
    resolveStationReference({
      assigned: `${String(operation.operation_name ?? "")} | ${String(operation.client_name ?? "")}`,
    })
  )
  if (!authorization.ok || !authorization.isAuthorized) {
    return NextResponse.json({ error: "La cuenta L1 no está autorizada para este puesto." }, { status: 403 })
  }

  const token = createStationDeviceEnrollmentToken()
  const expiresAt = new Date(Date.now() + STATION_DEVICE_ENROLLMENT_TTL_MS).toISOString()
  const { data: enrollment, error: insertError } = await admin
    .from("station_device_enrollments")
    .insert({
      operation_catalog_id: operationCatalogId,
      officer_user_id: officerUserId,
      device_label: deviceLabel,
      token_hash: hashStationDeviceEnrollmentToken(token),
      created_by_user_id: actor.userId,
      expires_at: expiresAt,
    })
    .select("id,expires_at")
    .single<EnrollmentRow>()
  if (insertError || !enrollment?.id) {
    return NextResponse.json({ error: "No se pudo crear la invitación de celular." }, { status: 500 })
  }

  const origin = new URL(request.url).origin
  return NextResponse.json({
    ok: true,
    enrollmentUrl: `${origin}/station-enroll?token=${encodeURIComponent(token)}`,
    expiresAt: enrollment.expires_at,
  })
}
