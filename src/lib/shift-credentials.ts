import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto"
import type { SupabaseClient } from "@supabase/supabase-js"

export type ShiftCredentialMethod = "pin" | "nfc"

const PIN_KEY_LENGTH = 32

function legacyPinHash(pin: string) {
  return createHash("sha256").update(`ho-station-shift:${pin}`).digest("hex")
}

export function hashShiftPin(pin: string) {
  const salt = randomBytes(16).toString("hex")
  const derived = scryptSync(pin, salt, PIN_KEY_LENGTH).toString("hex")
  return `scrypt$${salt}$${derived}`
}

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

export function verifyShiftPin(pin: string, storedHash: string) {
  const normalizedPin = String(pin ?? "").replace(/\D/g, "")
  const normalizedHash = String(storedHash ?? "").trim()
  if (!normalizedPin || !normalizedHash) return false

  if (!normalizedHash.startsWith("scrypt$")) {
    return safeEqual(legacyPinHash(normalizedPin), normalizedHash)
  }

  const [, salt, expected] = normalizedHash.split("$")
  if (!salt || !expected) return false
  try {
    const derived = scryptSync(normalizedPin, salt, PIN_KEY_LENGTH).toString("hex")
    return safeEqual(derived, expected)
  } catch {
    return false
  }
}

export function normalizeShiftNfcCode(value: unknown) {
  return String(value ?? "").trim().toUpperCase()
}

export async function verifyOfficerShiftCredential(
  admin: SupabaseClient,
  input: { officerUserId: string; method: ShiftCredentialMethod; credential: string },
) {
  const officerUserId = String(input.officerUserId ?? "").trim()
  const method = input.method === "nfc" ? "nfc" : "pin"
  const credential = method === "pin"
    ? String(input.credential ?? "").replace(/\D/g, "")
    : normalizeShiftNfcCode(input.credential)

  if (!officerUserId || !credential) {
    return { ok: false as const, status: 400, error: "Ingrese el PIN o acerque la credencial NFC del oficial." }
  }
  if (method === "pin" && (credential.length < 4 || credential.length > 8)) {
    return { ok: false as const, status: 400, error: "El PIN debe tener entre 4 y 8 dígitos." }
  }

  const { data, error } = await admin
    .from("users")
    .select("id,status,role_level,shift_pin_hash,shift_nfc_code")
    .eq("id", officerUserId)
    .maybeSingle<{
      id: string
      status?: string | null
      role_level?: number | null
      shift_pin_hash?: string | null
      shift_nfc_code?: string | null
    }>()

  if (error) {
    const message = String(error.message ?? "").toLowerCase()
    if (message.includes("shift_pin_hash") || message.includes("shift_nfc_code")) {
      return { ok: false as const, status: 503, error: "Ejecute la migración de credenciales de relevo antes de operar turnos." }
    }
    return { ok: false as const, status: 500, error: "No se pudo validar la credencial del oficial." }
  }

  const activeStatus = ["active", "activo"].includes(String(data?.status ?? "").trim().toLowerCase())
  if (!data?.id || !activeStatus || Number(data.role_level ?? 0) !== 1) {
    return { ok: false as const, status: 403, error: "El oficial no está activo para operar turnos." }
  }

  const matches = method === "pin"
    ? verifyShiftPin(credential, String(data.shift_pin_hash ?? ""))
    : safeEqual(normalizeShiftNfcCode(data.shift_nfc_code), credential)

  if (!matches) {
    return { ok: false as const, status: 401, error: "Credencial incorrecta o no configurada." }
  }

  return { ok: true as const, status: 200, error: null, method }
}

export async function ensureUniqueShiftNfcCode(
  admin: SupabaseClient,
  shiftNfcCode: string,
  excludingUserId?: string | null,
) {
  const normalized = normalizeShiftNfcCode(shiftNfcCode)
  if (!normalized) {
    return { ok: true, normalized, status: 200, error: null }
  }

  const { data, error } = await admin
    .from("users")
    .select("id")
    .eq("shift_nfc_code", normalized)
    .limit(5)

  if (error) {
    const message = String(error.message ?? "")
    if (message.toLowerCase().includes("shift_nfc_code")) {
      return { ok: false, normalized, status: 503, error: "Ejecute supabase/add_shift_nfc_unique_index.sql antes de configurar NFC de relevo." }
    }
    return { ok: false, normalized, status: 500, error: "No se pudo validar unicidad del NFC de relevo." }
  }

  const conflict = (data ?? []).some((row) => String((row as { id?: string | null }).id ?? "").trim() !== String(excludingUserId ?? "").trim())
  if (conflict) {
    return { ok: false, normalized, status: 409, error: "Ese NFC de relevo ya está asignado a otro usuario." }
  }

  return { ok: true, normalized, status: 200, error: null }
}
