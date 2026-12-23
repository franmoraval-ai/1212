import { createHash, randomBytes } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"

export const STATION_DEVICE_COOKIE = "ho_station_device"
export const STATION_DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365
export const STATION_DEVICE_ENROLLMENT_TTL_MS = 30 * 60 * 1000

export type StationDeviceRecord = {
  id: string
  operationCatalogId: string
  deviceLabel: string
  isEnabled: boolean
  registeredAt: string | null
  lastSeenAt: string | null
}

type StationDeviceRow = {
  id: string
  operation_catalog_id?: string | null
  device_label?: string | null
  is_enabled?: boolean | null
  registered_at?: string | null
  last_seen_at?: string | null
}

export function createStationDeviceToken() {
  return randomBytes(32).toString("base64url")
}

export function createStationDeviceEnrollmentToken() {
  return randomBytes(32).toString("base64url")
}

export function hashStationDeviceEnrollmentToken(token: string) {
  return createHash("sha256").update(`ho-station-enrollment:${String(token ?? "").trim()}`).digest("hex")
}

export function hashStationDeviceToken(token: string) {
  return createHash("sha256").update(`ho-station-device:${String(token ?? "").trim()}`).digest("hex")
}

export function readStationDeviceToken(request: Request) {
  const cookieHeader = String(request.headers.get("cookie") ?? "")
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=")
    if (rawName === STATION_DEVICE_COOKIE) return decodeURIComponent(rawValue.join("="))
  }
  return ""
}

export function isStationDevicesSchemaMissing(message: string) {
  const normalized = String(message ?? "").toLowerCase()
  return normalized.includes("station_devices") || normalized.includes("station_device_id")
}

function mapDevice(row: StationDeviceRow): StationDeviceRecord {
  return {
    id: String(row.id ?? "").trim(),
    operationCatalogId: String(row.operation_catalog_id ?? "").trim(),
    deviceLabel: String(row.device_label ?? "").trim(),
    isEnabled: row.is_enabled !== false,
    registeredAt: row.registered_at ?? null,
    lastSeenAt: row.last_seen_at ?? null,
  }
}

export async function validateStationDevice(
  admin: SupabaseClient,
  request: Request,
  operationCatalogId: string,
) {
  const token = readStationDeviceToken(request)
  if (!token) {
    return { ok: false as const, status: 403, error: "Este celular no está vinculado al puesto.", device: null }
  }

  const tokenHash = hashStationDeviceToken(token)
  const { data, error } = await admin
    .from("station_devices")
    .select("id,operation_catalog_id,device_label,is_enabled,registered_at,last_seen_at")
    .eq("token_hash", tokenHash)
    .eq("operation_catalog_id", String(operationCatalogId ?? "").trim())
    .maybeSingle<StationDeviceRow>()

  if (error) {
    if (isStationDevicesSchemaMissing(String(error.message ?? ""))) {
      return { ok: false as const, status: 503, error: "Ejecute la migración de dispositivos de puesto antes de operar turnos.", device: null }
    }
    return { ok: false as const, status: 500, error: "No se pudo validar el celular del puesto.", device: null }
  }

  if (!data?.id || data.is_enabled === false) {
    return { ok: false as const, status: 403, error: "Este celular no está autorizado para operar el puesto.", device: null }
  }

  await admin
    .from("station_devices")
    .update({ last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", data.id)

  return { ok: true as const, status: 200, error: null, device: mapDevice(data) }
}

export async function findStationDeviceRegistration(admin: SupabaseClient, operationCatalogId: string) {
  const { data, error } = await admin
    .from("station_devices")
    .select("id,operation_catalog_id,device_label,is_enabled,registered_at,last_seen_at")
    .eq("operation_catalog_id", String(operationCatalogId ?? "").trim())
    .maybeSingle<StationDeviceRow>()

  if (error) return { device: null, error }
  return { device: data?.id ? mapDevice(data) : null, error: null }
}
