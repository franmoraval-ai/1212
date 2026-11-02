import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"
import { loadManagedTeamScope, matchesActorOrManagedUser } from "@/lib/manager-hierarchy"
import { getAuthenticatedActor } from "@/lib/server-auth"
import { stationMatchesAssigned } from "@/lib/stations"
import { canAlertOfficer } from "@/lib/push-authorization"
import { isPushConfigured, sendPushToUserIds } from "@/lib/push-server"
import { buildInternalNoteWhatsappMessage } from "@/lib/internal-note-whatsapp"
import { notifyStationManagers } from "@/lib/whatsapp-station-notify"

const INTERNAL_NOTES_SLA_HOURS = Math.max(1, Number(process.env.NEXT_PUBLIC_INTERNAL_NOTES_SLA_HOURS ?? 24))
const DEFAULT_INTERNAL_NOTES_LIMIT = 400
const MAX_INTERNAL_NOTES_LIMIT = 1000

type InternalNoteRow = {
  id: string
  post_name?: string | null
  category?: string | null
  priority?: string | null
  detail?: string | null
  status?: string | null
  reported_by_user_id?: string | null
  reported_by_name?: string | null
  reported_by_email?: string | null
  assigned_to?: string | null
  assigned_to_user_id?: string | null
  resolution_note?: string | null
  created_at?: string | null
  updated_at?: string | null
  resolved_at?: string | null
}

type WhatsappInboundActionRow = {
  id?: string | null
  entity_id?: string | null
  user_id?: string | null
  action?: string | null
  status?: string | null
  error?: string | null
  created_at?: string | null
  processed_at?: string | null
}

type InternalNoteMutationBody = {
  id?: unknown
  operationName?: unknown
  postName?: unknown
  category?: unknown
  priority?: unknown
  detail?: unknown
  status?: unknown
  assignedTo?: unknown
  assignedToUserId?: unknown
  notifyAssignee?: unknown
  resolutionNote?: unknown
  resolvedAt?: unknown
  updatedAt?: unknown
  createdAt?: unknown
  reportedByName?: unknown
}

function normalizeInternalNote(row: InternalNoteRow) {
  return {
    id: String(row.id ?? ""),
    postName: String(row.post_name ?? ""),
    category: String(row.category ?? ""),
    priority: String(row.priority ?? ""),
    detail: String(row.detail ?? ""),
    status: String(row.status ?? ""),
    reportedByUserId: String(row.reported_by_user_id ?? ""),
    reportedByName: String(row.reported_by_name ?? ""),
    reportedByEmail: String(row.reported_by_email ?? ""),
    assignedTo: String(row.assigned_to ?? ""),
    assignedToUserId: String(row.assigned_to_user_id ?? ""),
    resolutionNote: String(row.resolution_note ?? ""),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    resolvedAt: row.resolved_at ?? null,
  }
}

function isOverdue(createdAt: string | null, status: string | null) {
  if (String(status ?? "abierta").trim().toLowerCase() === "resuelta") return false
  if (!createdAt) return false
  const createdAtMs = new Date(createdAt).getTime()
  if (!Number.isFinite(createdAtMs)) return false
  return Date.now() - createdAtMs >= INTERNAL_NOTES_SLA_HOURS * 60 * 60 * 1000
}

function resolveInternalNotesLimit(url: URL) {
  const raw = String(url.searchParams.get("limit") ?? "").trim()
  if (!raw) return DEFAULT_INTERNAL_NOTES_LIMIT

  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_INTERNAL_NOTES_LIMIT
  return Math.min(parsed, MAX_INTERNAL_NOTES_LIMIT)
}

function isMissingWhatsappActionsTable(error: { code?: string; message?: string } | null) {
  const message = String(error?.message ?? "").toLowerCase()
  return error?.code === "42P01" || error?.code === "PGRST205" || message.includes("whatsapp_inbound_actions") && message.includes("not find")
}

function canViewInternalNote(
  actor: { uid: string; userId: string; email: string; assigned?: string | null; roleLevel: number },
  managedTeamScope: { userIds: Set<string>; emails: Set<string> },
  note: InternalNoteRow
) {
  const roleLevel = Number(actor.roleLevel ?? 1)
  if (roleLevel >= 4) return true

  const ownOrManaged = matchesActorOrManagedUser(actor, managedTeamScope, {
    userId: note.reported_by_user_id,
    email: note.reported_by_email,
  })
  const assignedToActor = String(note.assigned_to_user_id ?? "").trim() === String(actor.userId ?? "").trim()

  if (roleLevel <= 1) return ownOrManaged
  if (ownOrManaged || assignedToActor) return true

  return stationMatchesAssigned(note.post_name, actor.assigned)
}

export async function GET(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  try {
    const url = new URL(request.url)
    const limit = resolveInternalNotesLimit(url)
    const includeAssignees = url.searchParams.get("includeAssignees") === "1"

    const { scope: managedTeamScope, error: managedTeamError } = await loadManagedTeamScope(admin, actor)
    if (managedTeamError) {
      return NextResponse.json({ error: managedTeamError }, { status: 500 })
    }

    const runNotesQuery = (selectClause: string) => admin
      .from("internal_notes")
      .select(selectClause)
      .order("created_at", { ascending: false })
      .limit(limit)

    let { data, error: queryError } = await runNotesQuery("id,post_name,category,priority,detail,status,reported_by_user_id,reported_by_name,reported_by_email,assigned_to,assigned_to_user_id,resolution_note,created_at,updated_at,resolved_at")
    if (queryError && String(queryError.message ?? "").toLowerCase().includes("assigned_to_user_id")) {
      const fallback = await runNotesQuery("id,post_name,category,priority,detail,status,reported_by_user_id,reported_by_name,reported_by_email,assigned_to,resolution_note,created_at,updated_at,resolved_at")
      data = fallback.data
      queryError = fallback.error
    }
    if (queryError) {
      return NextResponse.json({ error: queryError.message ?? "No se pudieron cargar las novedades internas." }, { status: 500 })
    }

    const noteRows = (Array.isArray(data) ? data : []) as unknown as InternalNoteRow[]
    const notes = noteRows
      .filter((note) => canViewInternalNote(actor, managedTeamScope, note))
      .map((note) => normalizeInternalNote(note))

    const whatsappResponsesByNote = new Map<string, Array<{
      id: string
      action: string
      status: string
      userName: string
      roleLevel: number | null
      createdAt: string | null
      processedAt: string | null
      error: string
    }>>()
    const noteIds = notes.map((note) => note.id).filter(Boolean)
    if (noteIds.length > 0) {
      const { data: actionData, error: actionsError } = await admin
        .from("whatsapp_inbound_actions")
        .select("id,entity_id,user_id,action,status,error,created_at,processed_at")
        .eq("entity_type", "internal_note")
        .in("entity_id", noteIds)
        .order("created_at", { ascending: false })

      if (actionsError && !isMissingWhatsappActionsTable(actionsError)) {
        return NextResponse.json({ error: "No se pudieron cargar las respuestas de WhatsApp." }, { status: 500 })
      }

      const actionRows = (Array.isArray(actionData) ? actionData : []) as unknown as WhatsappInboundActionRow[]
      const actionUserIds = Array.from(new Set(actionRows.map((row) => String(row.user_id ?? "")).filter(Boolean)))
      const usersById = new Map<string, { name: string; roleLevel: number | null }>()
      if (actionUserIds.length > 0) {
        const { data: actionUsers, error: actionUsersError } = await admin
          .from("users")
          .select("id,first_name,email,role_level")
          .in("id", actionUserIds)

        if (actionUsersError) {
          return NextResponse.json({ error: "No se pudieron identificar las respuestas de WhatsApp." }, { status: 500 })
        }

        for (const user of (actionUsers ?? []) as Array<Record<string, unknown>>) {
          const id = String(user.id ?? "")
          if (!id) continue
          usersById.set(id, {
            name: String(user.first_name ?? user.email ?? "Usuario").trim(),
            roleLevel: Number.isFinite(Number(user.role_level)) ? Number(user.role_level) : null,
          })
        }
      }

      for (const action of actionRows) {
        const noteId = String(action.entity_id ?? "")
        if (!noteId) continue
        const user = usersById.get(String(action.user_id ?? ""))
        const responses = whatsappResponsesByNote.get(noteId) ?? []
        responses.push({
          id: String(action.id ?? ""),
          action: String(action.action ?? ""),
          status: String(action.status ?? ""),
          userName: user?.name ?? "Sin identificar",
          roleLevel: user?.roleLevel ?? null,
          createdAt: action.created_at ?? null,
          processedAt: action.processed_at ?? null,
          error: String(action.error ?? ""),
        })
        whatsappResponsesByNote.set(noteId, responses)
      }
    }

    const notesWithWhatsappResponses = notes.map((note) => ({
      ...note,
      whatsappResponses: whatsappResponsesByNote.get(note.id) ?? [],
    }))
    const openCount = notes.filter((note) => String(note.status ?? "abierta") !== "resuelta").length
    const overdueCount = notes.filter((note) => isOverdue(note.createdAt, note.status)).length
    let assignees: Array<{ id: string; name: string; roleLevel: number; assigned: string }> = []
    if (includeAssignees && Number(actor.roleLevel ?? 1) >= 2) {
      const { data: userRows, error: usersError } = await admin
        .from("users")
        .select("id,first_name,email,role_level,status,assigned")
        .in("role_level", [2, 3])

      if (usersError) {
        return NextResponse.json({ error: "No se pudieron cargar los responsables disponibles." }, { status: 500 })
      }

      assignees = ((userRows ?? []) as Array<Record<string, unknown>>)
        .filter((target) => ["activo", "active"].includes(String(target.status ?? "").trim().toLowerCase()))
        .filter((target) => canAlertOfficer(actor, managedTeamScope, {
          id: String(target.id ?? ""),
          email: String(target.email ?? ""),
          assigned: String(target.assigned ?? ""),
        }))
        .map((target) => ({
          id: String(target.id ?? ""),
          name: String(target.first_name ?? target.email ?? "Responsable").trim(),
          roleLevel: Number(target.role_level ?? 2),
          assigned: String(target.assigned ?? "").trim(),
        }))
        .sort((left, right) => left.name.localeCompare(right.name, "es", { sensitivity: "base" }))
    }

    return NextResponse.json({
      notes: notesWithWhatsappResponses,
      openCount,
      overdueCount,
      assignees,
    })
  } catch (nextError) {
    return NextResponse.json(
      { error: nextError instanceof Error ? nextError.message : "No se pudieron cargar las novedades internas." },
      { status: 500 }
    )
  }
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim()
}

function normalizeStatus(value: unknown) {
  return normalizeText(value) || "abierta"
}

function buildInternalNoteInsertRow(
  body: InternalNoteMutationBody,
  actor: { uid: string; email: string; firstName?: string | null }
) {
  const createdAt = normalizeText(body.createdAt) || new Date().toISOString()
  const updatedAt = normalizeText(body.updatedAt) || createdAt

  return {
    post_name: normalizeText(body.postName),
    category: normalizeText(body.category) || "otro",
    priority: normalizeText(body.priority) || "media",
    detail: normalizeText(body.detail),
    status: normalizeStatus(body.status),
    reported_by_user_id: String(actor.uid ?? "").trim() || null,
    reported_by_name: normalizeText(body.reportedByName) || String(actor.firstName ?? actor.email ?? "Operador").trim() || "Operador",
    reported_by_email: String(actor.email ?? "").trim().toLowerCase() || null,
    assigned_to: normalizeText(body.assignedTo) || null,
    resolution_note: normalizeText(body.resolutionNote) || null,
    resolved_at: normalizeText(body.resolvedAt) || null,
    updated_at: updatedAt,
    created_at: createdAt,
  }
}

function buildInternalNoteUpdateRow(body: InternalNoteMutationBody) {
  const row: Record<string, unknown> = {}
  if (body.status !== undefined) row.status = normalizeStatus(body.status)
  if (body.assignedTo !== undefined) row.assigned_to = normalizeText(body.assignedTo) || null
  if (body.resolutionNote !== undefined) row.resolution_note = normalizeText(body.resolutionNote) || null
  if (body.resolvedAt !== undefined) row.resolved_at = normalizeText(body.resolvedAt) || null
  if (body.updatedAt !== undefined) row.updated_at = normalizeText(body.updatedAt) || new Date().toISOString()
  if (body.detail !== undefined) row.detail = normalizeText(body.detail)
  if (body.priority !== undefined) row.priority = normalizeText(body.priority) || "media"
  if (body.category !== undefined) row.category = normalizeText(body.category) || "otro"
  if (body.postName !== undefined) row.post_name = normalizeText(body.postName)
  return row
}

function canManageInternalNote(
  actor: { uid: string; email: string; assigned?: string | null; roleLevel: number },
  note: InternalNoteRow
) {
  const roleLevel = Number(actor.roleLevel ?? 1)
  if (roleLevel >= 3) return true
  if (roleLevel < 2) return false

  const userId = String(actor.uid ?? "").trim()
  const email = String(actor.email ?? "").trim().toLowerCase()
  const reportedByUserId = String(note.reported_by_user_id ?? "").trim()
  const reportedByEmail = String(note.reported_by_email ?? "").trim().toLowerCase()

  if (userId && reportedByUserId && reportedByUserId === userId) return true
  if (email && reportedByEmail && reportedByEmail === email) return true

  return stationMatchesAssigned(note.post_name, actor.assigned)
}

async function readInternalNoteById(admin: { from: (table: string) => any }, id: string) {
  const { data, error } = await admin
    .from("internal_notes")
    .select("id,post_name,reported_by_user_id,reported_by_email,status")
    .eq("id", id)
    .maybeSingle()

  return {
    row: (data as InternalNoteRow | null) ?? null,
    error: error ? String(error.message ?? "No se pudo validar la novedad interna.") : null,
  }
}

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  try {
    const body = (await request.json()) as InternalNoteMutationBody
    const noteId = randomUUID()
    const row = { id: noteId, ...buildInternalNoteInsertRow(body, actor) }

    if (!normalizeText(row.post_name) || !normalizeText(row.detail)) {
      return NextResponse.json({ error: "Puesto y detalle son obligatorios." }, { status: 400 })
    }

    const { error: insertError } = await admin.from("internal_notes").insert(row)
    if (insertError) {
      return NextResponse.json({ error: String(insertError.message ?? "No se pudo crear la novedad interna.") }, { status: 500 })
    }

    await notifyStationManagers(admin, {
      operationName: normalizeText(body.operationName),
      postName: String(row.post_name ?? ""),
      message: buildInternalNoteWhatsappMessage({
        postName: String(row.post_name ?? ""),
        category: String(row.category ?? ""),
        priority: String(row.priority ?? ""),
        detail: String(row.detail ?? ""),
      }),
      context: `internal-note:new:${noteId}`,
      metadata: {
        supervisorName: actor.firstName || actor.email,
        site: String(row.post_name ?? ""),
        category: String(row.category ?? "Novedad interna"),
        priority: String(row.priority ?? "normal"),
      },
    })

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado creando la novedad interna." }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  try {
    const body = (await request.json()) as InternalNoteMutationBody
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const current = await readInternalNoteById(admin, id)
    if (current.error) {
      return NextResponse.json({ error: current.error }, { status: 500 })
    }

    if (!current.row) {
      return NextResponse.json({ error: "Novedad interna no encontrada." }, { status: 404 })
    }

    if (!canManageInternalNote(actor, current.row)) {
      return NextResponse.json({ error: "Sin permiso para actualizar esta novedad interna." }, { status: 403 })
    }

    const assignedToUserId = body.assignedToUserId === undefined ? undefined : normalizeText(body.assignedToUserId)
    let assignedTarget: { id: string; name: string } | null = null
    if (assignedToUserId !== undefined) {
      if (Number(actor.roleLevel ?? 1) < 2) {
        return NextResponse.json({ error: "Solo L2-L4 pueden asignar responsables." }, { status: 403 })
      }

      if (assignedToUserId) {
        const { data: target, error: targetError } = await admin
          .from("users")
          .select("id,first_name,email,role_level,status,assigned")
          .eq("id", assignedToUserId)
          .maybeSingle()
        if (targetError) {
          return NextResponse.json({ error: "No se pudo validar el responsable seleccionado." }, { status: 500 })
        }
        if (!target || ![2, 3].includes(Number(target.role_level ?? 0)) || !["activo", "active"].includes(String(target.status ?? "").trim().toLowerCase())) {
          return NextResponse.json({ error: "Seleccione un responsable L2 o L3 activo." }, { status: 400 })
        }

        const { scope: managedTeamScope, error: managedTeamError } = await loadManagedTeamScope(admin, actor)
        if (managedTeamError) {
          return NextResponse.json({ error: managedTeamError }, { status: 500 })
        }
        if (!canAlertOfficer(actor, managedTeamScope, {
          id: String(target.id ?? ""),
          email: String(target.email ?? ""),
          assigned: String(target.assigned ?? ""),
        })) {
          return NextResponse.json({ error: "El responsable seleccionado está fuera de su ámbito." }, { status: 403 })
        }
        assignedTarget = {
          id: String(target.id ?? ""),
          name: String(target.first_name ?? target.email ?? "Responsable").trim(),
        }
      }
    }

    const row = buildInternalNoteUpdateRow(body)
    if (assignedToUserId !== undefined) {
      row.assigned_to_user_id = assignedTarget?.id || null
      row.assigned_to = assignedTarget?.name || null
    }
    if (Object.keys(row).length === 0) {
      return NextResponse.json({ error: "No hay cambios para aplicar." }, { status: 400 })
    }

    const { error: updateError } = await admin.from("internal_notes").update(row).eq("id", id)
    if (updateError) {
      if (String(updateError.message ?? "").toLowerCase().includes("assigned_to_user_id")) {
        return NextResponse.json({ error: "Aplique la migración de responsables de novedades internas." }, { status: 503 })
      }
      return NextResponse.json({ error: String(updateError.message ?? "No se pudo actualizar la novedad interna.") }, { status: 500 })
    }

    let delivery = null
    if (assignedTarget && body.notifyAssignee === true) {
      if (!isPushConfigured()) {
        return NextResponse.json({ ok: true, warning: "Responsable asignado, pero las notificaciones push no están configuradas.", delivery: { sent: 0, targeted: 0, removed: 0 } })
      }
      delivery = await sendPushToUserIds(admin, [assignedTarget.id], {
        title: "Novedad interna asignada",
        body: `${String(current.row.post_name ?? "Puesto")}: revise la novedad interna que requiere atención.`.slice(0, 400),
        url: "/internal-notes",
        tag: `internal-note-${id}`,
      })
    }

    return NextResponse.json({ ok: true, delivery })
  } catch {
    return NextResponse.json({ error: "Error inesperado actualizando la novedad interna." }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  try {
    const body = (await request.json()) as InternalNoteMutationBody
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const current = await readInternalNoteById(admin, id)
    if (current.error) {
      return NextResponse.json({ error: current.error }, { status: 500 })
    }

    if (!current.row) {
      return NextResponse.json({ error: "Novedad interna no encontrada." }, { status: 404 })
    }

    if (!canManageInternalNote(actor, current.row)) {
      return NextResponse.json({ error: "Sin permiso para eliminar esta novedad interna." }, { status: 403 })
    }

    const currentStatus = String(current.row.status ?? "abierta").trim().toLowerCase()
    if (Number(actor.roleLevel ?? 0) < 4 && currentStatus !== "resuelta") {
      return NextResponse.json({ error: "Solo se puede eliminar una novedad interna resuelta." }, { status: 400 })
    }

    const { error: deleteError } = await admin.from("internal_notes").delete().eq("id", id)
    if (deleteError) {
      return NextResponse.json({ error: String(deleteError.message ?? "No se pudo eliminar la novedad interna.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado eliminando la novedad interna." }, { status: 500 })
  }
}
