import { NextResponse } from "next/server"
import { getAuthenticatedActor } from "@/lib/server-auth"
import {
  createStationDeviceToken,
  hashStationDeviceEnrollmentToken,
  hashStationDeviceToken,
  STATION_DEVICE_COOKIE,
  STATION_DEVICE_COOKIE_MAX_AGE,
} from "@/lib/station-devices"

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "Inicie sesión con la cuenta L1 indicada." }, { status })
  if (Number(actor.roleLevel ?? 0) !== 1) {
    return NextResponse.json({ error: "Solo la cuenta L1 indicada puede completar este vínculo." }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as { token?: string }
  const token = String(body.token ?? "").trim()
  if (!token) return NextResponse.json({ error: "Falta token de vinculación." }, { status: 400 })

  const tokenHash = hashStationDeviceEnrollmentToken(token)
  const { data: enrollment, error: lookupError } = await admin
    .from("station_device_enrollments")
    .select("id,operation_catalog_id,officer_user_id,device_label,expires_at,consumed_at")
    .eq("token_hash", tokenHash)
    .maybeSingle()
  if (lookupError || !enrollment?.id) return NextResponse.json({ error: "Invitación no disponible." }, { status: 404 })
  if (enrollment.consumed_at || Date.parse(String(enrollment.expires_at)) <= Date.now()) {
    return NextResponse.json({ error: "La invitación venció o ya fue utilizada." }, { status: 410 })
  }
  if (String(enrollment.officer_user_id ?? "") !== actor.userId) {
    return NextResponse.json({ error: "Esta invitación pertenece a otra cuenta L1." }, { status: 403 })
  }

  const now = new Date().toISOString()
  const { data: claimed, error: claimError } = await admin
    .from("station_device_enrollments")
    .update({ consumed_at: now, consumed_by_user_id: actor.userId })
    .eq("id", enrollment.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle()
  if (claimError || !claimed?.id) {
    return NextResponse.json({ error: "La invitación ya fue utilizada." }, { status: 409 })
  }

  const deviceToken = createStationDeviceToken()
  const operationCatalogId = String(enrollment.operation_catalog_id ?? "")
  const deviceLabel = String(enrollment.device_label ?? "")
  const { data: device, error: deviceError } = await admin
    .from("station_devices")
    .upsert({
      operation_catalog_id: operationCatalogId,
      device_label: deviceLabel,
      token_hash: hashStationDeviceToken(deviceToken),
      is_enabled: true,
      registered_by_user_id: actor.userId,
      registered_at: now,
      last_seen_at: now,
      updated_at: now,
    }, { onConflict: "operation_catalog_id" })
    .select("id")
    .single()

  if (deviceError || !device?.id) {
    await admin.from("station_device_enrollments")
      .update({ consumed_at: null, consumed_by_user_id: null })
      .eq("id", enrollment.id)
    return NextResponse.json({ error: "No se pudo completar la vinculación." }, { status: 500 })
  }

  const { error: profileError } = await admin
    .from("station_profiles")
    .upsert({
      operation_catalog_id: operationCatalogId,
      device_label: deviceLabel,
      is_enabled: true,
    }, { onConflict: "operation_catalog_id" })
  if (profileError) {
    return NextResponse.json({ error: "El celular quedó vinculado, pero no se pudo actualizar el perfil operativo." }, { status: 500 })
  }

  const response = NextResponse.json({ ok: true, operationCatalogId, deviceLabel })
  response.cookies.set(STATION_DEVICE_COOKIE, deviceToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: STATION_DEVICE_COOKIE_MAX_AGE,
  })
  return response
}
