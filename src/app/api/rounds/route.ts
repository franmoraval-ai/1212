import { NextResponse } from "next/server"
import { buildAssignedScope, splitAssignedScope } from "@/lib/personnel-assignment"
import { stationMatchesAssigned } from "@/lib/stations"
import { getAuthenticatedActor, isDirector } from "@/lib/server-auth"

const ROUND_WRITE_FIELDS = new Set([
  "id", "name", "post", "status", "frequency", "lng", "lat", "checkpoints",
  "operation_id", "puesto_base", "instructions", "created_at",
])
const ROUND_PATCH_FIELDS = new Set([...ROUND_WRITE_FIELDS].filter((field) => field !== "created_at"))
const CHECKPOINT_FIELDS = new Set(["name", "qrCodes", "qr_codes", "nfcCodes", "nfc_codes", "lat", "lng"])
const ROUND_STATUSES = new Set(["Activa", "Inactiva"])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const LEGACY_CLIENT_ID_PATTERN = /^\d{10,16}-[a-z0-9]{6,16}$/i

type ValidationResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function validateText(value: unknown, field: string, maxLength: number, options?: { nullable?: boolean; required?: boolean }) {
  if (value === null && options?.nullable) return { ok: true as const, value: null }
  if (typeof value !== "string") return { ok: false as const, error: `${field} debe ser texto.` }
  const normalized = value.trim()
  if ((options?.required || value.length > 0) && !normalized) return { ok: false as const, error: `${field} no puede estar vacío.` }
  if (normalized.length > maxLength) return { ok: false as const, error: `${field} excede ${maxLength} caracteres.` }
  return { ok: true as const, value: normalized }
}

function validateCoordinate(value: unknown, field: "lat" | "lng") {
  if (value === null) return { ok: true as const, value: null }
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false as const, error: `${field} debe ser numérico.` }
  const limit = field === "lat" ? 90 : 180
  if (value < -limit || value > limit) return { ok: false as const, error: `${field} está fuera de rango.` }
  return { ok: true as const, value }
}

function validateCodeList(value: unknown, field: string) {
  if (!Array.isArray(value) || value.length > 50) return { ok: false as const, error: `${field} debe ser un arreglo de hasta 50 códigos.` }
  const codes: string[] = []
  for (const code of value) {
    if (typeof code !== "string" || !code.trim() || code.trim().length > 200) {
      return { ok: false as const, error: `${field} contiene un código inválido.` }
    }
    codes.push(code.trim())
  }
  return { ok: true as const, value: codes }
}

function validateCheckpoints(value: unknown) {
  if (!Array.isArray(value) || value.length > 100) {
    return { ok: false as const, error: "checkpoints debe ser un arreglo de hasta 100 elementos." }
  }
  const checkpoints: Record<string, unknown>[] = []
  for (const checkpoint of value) {
    if (!isPlainObject(checkpoint)) return { ok: false as const, error: "Checkpoint inválido." }
    const unknown = Object.keys(checkpoint).find((key) => !CHECKPOINT_FIELDS.has(key))
    if (unknown) return { ok: false as const, error: `Campo de checkpoint no permitido: ${unknown}.` }
    const next: Record<string, unknown> = {}
    if ("name" in checkpoint) {
      const result = validateText(checkpoint.name, "checkpoint.name", 120, { required: true })
      if (!result.ok) return result
      next.name = result.value
    } else {
      return { ok: false as const, error: "checkpoint.name es obligatorio." }
    }
    for (const field of ["qrCodes", "qr_codes", "nfcCodes", "nfc_codes"] as const) {
      if (field in checkpoint) {
        const result = validateCodeList(checkpoint[field], `checkpoint.${field}`)
        if (!result.ok) return result
        next[field] = result.value
      }
    }
    for (const field of ["lat", "lng"] as const) {
      if (field in checkpoint) {
        const result = validateCoordinate(checkpoint[field], field)
        if (!result.ok) return result
        next[field] = result.value
      }
    }
    checkpoints.push(next)
  }
  return { ok: true as const, value: checkpoints }
}

function validateRoundDto(body: unknown, mode: "post" | "patch"): ValidationResult {
  if (!isPlainObject(body)) return { ok: false, error: "El cuerpo debe ser un objeto JSON." }
  const allowed = mode === "post" ? ROUND_WRITE_FIELDS : ROUND_PATCH_FIELDS
  const unknown = Object.keys(body).find((key) => !allowed.has(key))
  if (unknown) return { ok: false, error: `Campo no permitido: ${unknown}.` }

  const payload: Record<string, unknown> = {}
  const textFields: Array<[string, number, { nullable?: boolean; required?: boolean }?]> = [
    ["name", 120, { required: mode === "post" }],
    ["post", 160, { required: mode === "post" }],
    ["frequency", 80],
    ["operation_id", 160, { nullable: true }],
    ["puesto_base", 160, { nullable: true }],
    ["instructions", 2000, { nullable: true }],
  ]
  for (const [field, maxLength, options] of textFields) {
    if (field in body) {
      const result = validateText(body[field], field, maxLength, options)
      if (!result.ok) return result
      payload[field] = result.value
    }
  }
  if (mode === "post" && (!("name" in body) || !("post" in body))) {
    return { ok: false, error: "Nombre de ronda y puesto son obligatorios." }
  }
  if ("status" in body) {
    if (typeof body.status !== "string" || !ROUND_STATUSES.has(body.status.trim())) {
      return { ok: false, error: "status debe ser Activa o Inactiva." }
    }
    payload.status = body.status.trim()
  }
  for (const field of ["lat", "lng"] as const) {
    if (field in body) {
      const result = validateCoordinate(body[field], field)
      if (!result.ok) return result
      payload[field] = result.value
    }
  }
  if ("checkpoints" in body) {
    const result = validateCheckpoints(body.checkpoints)
    if (!result.ok) return result
    payload.checkpoints = result.value
  }
  if ("id" in body) {
    if (typeof body.id !== "string" || (!UUID_PATTERN.test(body.id.trim()) && !LEGACY_CLIENT_ID_PATTERN.test(body.id.trim()))) {
      return { ok: false, error: "id debe ser un identificador de ronda válido." }
    }
    payload.id = body.id.trim()
  }
  if (mode === "post" && "created_at" in body) {
    if (typeof body.created_at !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(body.created_at) || !Number.isFinite(Date.parse(body.created_at))) {
      return { ok: false, error: "created_at debe ser una fecha ISO válida." }
    }
    // Compatibilidad con clientes existentes: la fecha se valida, pero no se
    // persiste. PostgreSQL asigna created_at mediante su DEFAULT now().
  }
  if (mode === "patch") delete payload.id
  if (mode === "patch" && Object.keys(payload).length === 0) return { ok: false, error: "No hay cambios para aplicar." }
  return { ok: true, payload }
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim()
}

function isWindowActive(validFrom: unknown, validTo: unknown, now = Date.now()) {
  const from = validFrom ? new Date(String(validFrom)).getTime() : null
  const to = validTo ? new Date(String(validTo)).getTime() : null
  if (from && Number.isFinite(from) && from > now) return false
  if (to && Number.isFinite(to) && to < now) return false
  return true
}

function canManageRoundDefinitions(actor: { roleLevel: number }) {
  return Number(actor.roleLevel ?? 0) >= 2
}

async function loadActorScopedAssignments(admin: { from: (table: string) => any }, actor: { userId: string; assigned: string | null }) {
  const result = await admin
    .from("station_officer_authorizations")
    .select("is_active,valid_from,valid_to,operation_catalog:operation_catalog_id(operation_name,client_name)")
    .eq("officer_user_id", actor.userId)
    .eq("is_active", true)

  if (result.error) {
    const fallback = normalizeText(actor.assigned)
    return fallback ? [fallback] : []
  }

  const scopes = ((result.data ?? []) as Array<Record<string, unknown>>)
    .filter((row) => isWindowActive(row.valid_from, row.valid_to))
    .map((row) => {
      const catalog = Array.isArray(row.operation_catalog)
        ? (row.operation_catalog[0] as Record<string, unknown> | undefined)
        : (row.operation_catalog as Record<string, unknown> | null)
      const operationName = normalizeText(catalog?.operation_name)
      const clientName = normalizeText(catalog?.client_name)
      if (!operationName || !clientName) return ""
      return buildAssignedScope(operationName, clientName)
    })
    .filter(Boolean)

  if (scopes.length > 0) return scopes
  const fallback = normalizeText(actor.assigned)
  return fallback ? [fallback] : []
}

function isPostWithinScopes(post: string, scopes: string[]) {
  const candidate = normalizeText(post)
  if (!candidate) return false
  return scopes.some((scope) => stationMatchesAssigned(candidate, scope))
}

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!canManageRoundDefinitions(actor)) {
    return NextResponse.json({ error: "Solo L2-L4 puede administrar definiciones de ronda." }, { status: 403 })
  }

  try {
    const body = await request.json().catch(() => null)
    const validation = validateRoundDto(body, "post")
    if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 })
    const roundPost = String(validation.payload.post)

    if (!isDirector(actor)) {
      const scopes = await loadActorScopedAssignments(admin, { userId: actor.userId, assigned: actor.assigned })
      if (!isPostWithinScopes(roundPost, scopes)) {
        return NextResponse.json({ error: "El puesto de la ronda está fuera de su dominio autorizado." }, { status: 403 })
      }
    }

    const { error: insertError } = await admin.from("rounds").insert(validation.payload)
    if (insertError) {
      const message = String(insertError.message ?? "No se pudo crear la ronda.")
      const errorStatus = message.toLowerCase().includes("duplicate") ? 409 : 500
      return NextResponse.json({ error: message }, { status: errorStatus })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado creando ronda." }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!canManageRoundDefinitions(actor)) {
    return NextResponse.json({ error: "Solo L2-L4 puede administrar definiciones de ronda." }, { status: 403 })
  }

  try {
    const body = await request.json().catch(() => null)
    if (!isPlainObject(body)) return NextResponse.json({ error: "El cuerpo debe ser un objeto JSON." }, { status: 400 })
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }
    const validation = validateRoundDto(body, "patch")
    if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 })
    const payload = validation.payload

    if (!isDirector(actor)) {
      const { data: currentRound, error: currentRoundError } = await admin
        .from("rounds")
        .select("post")
        .eq("id", id)
        .maybeSingle<{ post: string | null }>()

      if (currentRoundError) {
        return NextResponse.json({ error: "No se pudo validar el puesto actual de la ronda." }, { status: 500 })
      }

      const currentPost = normalizeText(currentRound?.post)
      const nextPost = normalizeText(payload.post ?? currentPost)
      if (!currentPost || !nextPost) {
        return NextResponse.json({ error: "No se pudo determinar el puesto de la ronda." }, { status: 400 })
      }

      const scopes = await loadActorScopedAssignments(admin, { userId: actor.userId, assigned: actor.assigned })
      if (!isPostWithinScopes(currentPost, scopes) || !isPostWithinScopes(nextPost, scopes)) {
        return NextResponse.json({ error: "El puesto de la ronda está fuera de su dominio autorizado." }, { status: 403 })
      }
    }

    const { error: updateError } = await admin.from("rounds").update(payload).eq("id", id)
    if (updateError) {
      return NextResponse.json({ error: String(updateError.message ?? "No se pudo actualizar la ronda.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado actualizando ronda." }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo L4 puede administrar definiciones de ronda." }, { status: 403 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const { error: deleteError } = await admin.from("rounds").delete().eq("id", id)
    if (deleteError) {
      return NextResponse.json({ error: String(deleteError.message ?? "No se pudo eliminar la ronda.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado eliminando ronda." }, { status: 500 })
  }
}
