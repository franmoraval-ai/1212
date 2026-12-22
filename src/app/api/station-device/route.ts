import { NextResponse } from "next/server"
import { getAuthenticatedActor, isDirector } from "@/lib/server-auth"
import {
  createStationDeviceToken,
  findStationDeviceRegistration,
  hashStationDeviceToken,
  isStationDevicesSchemaMissing,
  STATION_DEVICE_COOKIE,
  STATION_DEVICE_COOKIE_MAX_AGE,
  validateStationDevice,
} from "@/lib/station-devices"

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge: STATION_DEVICE_COOKIE_MAX_AGE,
  }
}

export async function GET(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "No autenticado." }, { status })

  const operationCatalogId = String(new URL(request.url).searchParams.get("operationCatalogId") ?? "").trim()
  if (!operationCatalogId) return NextResponse.json({ error: "Falta operationCatalogId." }, { status: 400 })

  const registration = await findStationDeviceRegistration(admin, operationCatalogId)
  if (registration.error) {
    const message = String(registration.error.message ?? "")
    return NextResponse.json({
      error: isStationDevicesSchemaMissing(message)
        ? "Ejecute la migración de dispositivos de puesto antes de vincular el celular."
        : "No se pudo consultar el dispositivo del puesto.",
    }, { status: isStationDevicesSchemaMissing(message) ? 503 : 500 })
  }

  const current = await validateStationDevice(admin, request, operationCatalogId)
  return NextResponse.json({
    registered: Boolean(registration.device?.id && registration.device.isEnabled),
    boundHere: current.ok,
    device: registration.device,
  })
}

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  if (!isDirector(actor)) return NextResponse.json({ error: "Solo nivel 4 puede vincular el celular del puesto." }, { status: 403 })

  try {
    const body = (await request.json()) as { operationCatalogId?: string; deviceLabel?: string }
    const operationCatalogId = String(body.operationCatalogId ?? "").trim()
    const deviceLabel = String(body.deviceLabel ?? "").trim()
    if (!operationCatalogId || !deviceLabel) {
      return NextResponse.json({ error: "Seleccione el puesto e indique una etiqueta para el celular." }, { status: 400 })
    }

    const { data: operation, error: operationError } = await admin
      .from("operation_catalog")
      .select("id,operation_name,client_name,is_active")
      .eq("id", operationCatalogId)
      .maybeSingle<{ id: string; operation_name?: string | null; client_name?: string | null; is_active?: boolean | null }>()

    if (operationError) return NextResponse.json({ error: "No se pudo validar el puesto." }, { status: 500 })
    if (!operation?.id || operation.is_active === false) return NextResponse.json({ error: "El puesto no existe o está inactivo." }, { status: 404 })

    const token = createStationDeviceToken()
    const now = new Date().toISOString()
    const { data: device, error: upsertError } = await admin
      .from("station_devices")
      .upsert({
        operation_catalog_id: operationCatalogId,
        device_label: deviceLabel,
        token_hash: hashStationDeviceToken(token),
        is_enabled: true,
        registered_by_user_id: actor.userId,
        registered_at: now,
        last_seen_at: now,
        updated_at: now,
      }, { onConflict: "operation_catalog_id" })
      .select("id,device_label")
      .single<{ id: string; device_label?: string | null }>()

    if (upsertError) {
      const message = String(upsertError.message ?? "")
      return NextResponse.json({
        error: isStationDevicesSchemaMissing(message)
          ? "Ejecute la migración de dispositivos de puesto antes de vincular el celular."
          : "No se pudo vincular el celular al puesto.",
      }, { status: isStationDevicesSchemaMissing(message) ? 503 : 500 })
    }

    const { error: profileError } = await admin
      .from("station_profiles")
      .upsert({
        operation_catalog_id: operationCatalogId,
        device_label: deviceLabel,
        is_enabled: true,
      }, { onConflict: "operation_catalog_id" })
    if (profileError) {
      await admin.from("station_devices").update({ is_enabled: false }).eq("operation_catalog_id", operationCatalogId)
      return NextResponse.json({ error: "No se pudo sincronizar el perfil operativo del puesto. El vínculo fue cancelado." }, { status: 500 })
    }

    const response = NextResponse.json({
      ok: true,
      device: {
        id: String(device?.id ?? ""),
        deviceLabel: String(device?.device_label ?? deviceLabel),
        operationCatalogId,
      },
    })
    response.cookies.set(STATION_DEVICE_COOKIE, token, cookieOptions())
    return response
  } catch {
    return NextResponse.json({ error: "Error inesperado vinculando el celular." }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  if (!isDirector(actor)) return NextResponse.json({ error: "Solo nivel 4 puede desvincular el celular del puesto." }, { status: 403 })

  const operationCatalogId = String(new URL(request.url).searchParams.get("operationCatalogId") ?? "").trim()
  if (!operationCatalogId) return NextResponse.json({ error: "Falta operationCatalogId." }, { status: 400 })

  const { error: updateError } = await admin
    .from("station_devices")
    .update({ is_enabled: false, updated_at: new Date().toISOString() })
    .eq("operation_catalog_id", operationCatalogId)

  if (updateError) return NextResponse.json({ error: "No se pudo desvincular el celular." }, { status: 500 })
  await admin
    .from("station_profiles")
    .update({ device_label: null })
    .eq("operation_catalog_id", operationCatalogId)
  const response = NextResponse.json({ ok: true })
  response.cookies.set(STATION_DEVICE_COOKIE, "", { ...cookieOptions(), maxAge: 0 })
  return response
}
