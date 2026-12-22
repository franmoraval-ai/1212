import { NextResponse } from "next/server"
import { buildSingleSupervisionPdfData } from "@/app/(dashboard)/supervision/supervision-helpers"
import { isClientPortalMode, normalizePermissions } from "@/lib/access-control"
import { createPdfBlob } from "@/lib/pdf-export-utils"
import { createEmptyManagedTeamScope } from "@/lib/manager-hierarchy"
import { getBearerTokenFromRequest } from "@/lib/request-supabase"
import { getAuthenticatedActor } from "@/lib/server-auth"
import { canViewSupervisionRecord, loadActorSupervisionScopes } from "@/lib/supervision-visibility"
import { SUPERVISION_DETAIL_SELECT_EXTENDED, SUPERVISION_DETAIL_SELECT_STABLE } from "@/lib/supervision-selects"
import { sendWhatsappDocumentTemplate } from "@/lib/whatsapp-cloud-api"
import { normalizeWhatsappPhone } from "@/lib/whatsapp-outbound"

function normalizeText(value: unknown) {
  return String(value ?? "").trim()
}

function isActiveStatus(value: unknown) {
  return ["active", "activo"].includes(normalizeText(value).toLowerCase())
}

function buildRecipientActor(recipient: Record<string, unknown>) {
  return {
    uid: normalizeText(recipient.id),
    userId: normalizeText(recipient.id),
    email: normalizeText(recipient.email).toLowerCase(),
    firstName: normalizeText(recipient.first_name) || null,
    status: normalizeText(recipient.status) || null,
    assigned: normalizeText(recipient.assigned) || null,
    roleLevel: Number(recipient.role_level ?? 0),
    customPermissions: normalizePermissions(recipient.custom_permissions),
  }
}

async function loadSupervisionForWhatsApp(admin: { from: (table: string) => any }, supervisionId: string) {
  let { data, error } = await admin
    .from("supervisions")
    .select(SUPERVISION_DETAIL_SELECT_EXTENDED)
    .eq("id", supervisionId)
    .maybeSingle()

  if (error) {
    const fallback = await admin
      .from("supervisions")
      .select(SUPERVISION_DETAIL_SELECT_STABLE)
      .eq("id", supervisionId)
      .maybeSingle()
    data = fallback.data
    error = fallback.error
  }
  return { data, error }
}

async function canActorViewSupervision(
  admin: { from: (table: string) => any },
  actor: NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>["actor"]>,
  supervision: Record<string, unknown>
) {
  const actorScopes = Number(actor.roleLevel ?? 0) === 3
    ? await loadActorSupervisionScopes(admin, actor)
    : []
  return {
    allowed: canViewSupervisionRecord(actor, createEmptyManagedTeamScope(), supervision, actorScopes),
    error: null,
  }
}

function camelizeRow(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    value,
  ]))
}

export async function GET(request: Request) {
  if (!getBearerTokenFromRequest(request)) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 })
  }

  const { actor, admin, error, status } = await getAuthenticatedActor(request)
  if (!actor || !admin) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }
  if (actor.roleLevel < 2) {
    return NextResponse.json({ error: "No tiene permisos para enviar boletas de supervisión." }, { status: 403 })
  }

  const supervisionId = normalizeText(new URL(request.url).searchParams.get("supervisionId"))
  if (!supervisionId) {
    return NextResponse.json({ error: "Falta supervisionId." }, { status: 400 })
  }

  const { data: supervision, error: supervisionError } = await loadSupervisionForWhatsApp(admin, supervisionId)
  if (supervisionError) {
    return NextResponse.json({ error: "No se pudo validar la boleta." }, { status: 500 })
  }
  if (!supervision) {
    return NextResponse.json({ error: "Boleta no encontrada." }, { status: 404 })
  }

  const supervisionRow = supervision as unknown as Record<string, unknown>
  const actorAccess = await canActorViewSupervision(admin, actor, supervisionRow)
  if (actorAccess.error) {
    return NextResponse.json({ error: actorAccess.error }, { status: 500 })
  }
  if (!actorAccess.allowed) {
    return NextResponse.json({ error: "No tiene acceso a esta boleta." }, { status: 403 })
  }

  const { data, error: recipientsError } = await admin
    .from("users")
    .select("id,first_name,email,assigned,role_level,status,whatsapp_phone,custom_permissions")
    .in("role_level", [2, 3, 4])

  if (recipientsError) {
    return NextResponse.json({ error: "No se pudieron cargar destinatarios." }, { status: 500 })
  }

  const candidates = Array.isArray(data) ? data as Array<Record<string, unknown>> : []
  const authorized = await Promise.all(candidates.map(async (recipient) => {
    const recipientActor = buildRecipientActor(recipient)
    const phone = normalizeWhatsappPhone(recipient.whatsapp_phone)
    if (
      !recipientActor.userId
      || !isActiveStatus(recipient.status)
      || recipientActor.roleLevel < 2
      || isClientPortalMode(recipientActor.customPermissions)
      || phone.length < 8
    ) return null

    const recipientScopes = recipientActor.roleLevel === 3
      ? await loadActorSupervisionScopes(admin, recipientActor)
      : []
    if (!canViewSupervisionRecord(recipientActor, createEmptyManagedTeamScope(), supervisionRow, recipientScopes)) {
      return null
    }

    return {
      id: recipientActor.userId,
      firstName: recipientActor.firstName || recipientActor.email || "Usuario",
      roleLevel: recipientActor.roleLevel,
      whatsappPhoneLast4: phone.slice(-4),
    }
  }))

  return NextResponse.json({
    personnel: authorized
      .filter((recipient): recipient is NonNullable<typeof recipient> => recipient !== null)
      .sort((left, right) => left.firstName.localeCompare(right.firstName)),
  })
}

export async function POST(request: Request) {
  const { actor, admin, error, status } = await getAuthenticatedActor(request)
  if (!actor || !admin) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }
  if (actor.roleLevel < 2) {
    return NextResponse.json({ error: "No tiene permisos para enviar boletas de supervisión." }, { status: 403 })
  }

  let body: { supervisionId?: unknown; recipientUserId?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Solicitud de envío no válida." }, { status: 400 })
  }

  const supervisionId = normalizeText(body.supervisionId)
  const recipientUserId = normalizeText(body.recipientUserId)
  if (!supervisionId || !recipientUserId) {
    return NextResponse.json({ error: "Boleta y destinatario son obligatorios." }, { status: 400 })
  }

  const { data: supervision, error: supervisionError } = await loadSupervisionForWhatsApp(admin, supervisionId)

  if (supervisionError) {
    return NextResponse.json({ error: "No se pudo validar la boleta." }, { status: 500 })
  }
  if (!supervision) {
    return NextResponse.json({ error: "Boleta no encontrada." }, { status: 404 })
  }
  const supervisionRow = supervision as unknown as Record<string, unknown>

  const actorAccess = await canActorViewSupervision(admin, actor, supervisionRow)
  if (actorAccess.error) {
    return NextResponse.json({ error: actorAccess.error }, { status: 500 })
  }
  if (!actorAccess.allowed) {
    return NextResponse.json({ error: "No tiene acceso a esta boleta." }, { status: 403 })
  }

  const { data: recipient, error: recipientError } = await admin
    .from("users")
    .select("id,first_name,email,assigned,role_level,status,whatsapp_phone,custom_permissions")
    .eq("id", recipientUserId)
    .maybeSingle()

  const phone = normalizeWhatsappPhone(recipient?.whatsapp_phone)
  if (
    recipientError
    || !recipient
    || Number(recipient.role_level ?? 0) < 2
    || !isActiveStatus(recipient.status)
    || isClientPortalMode(normalizePermissions(recipient.custom_permissions))
    || phone.length < 8
  ) {
    return NextResponse.json({ error: "El destinatario no está activo o no tiene WhatsApp configurado." }, { status: 400 })
  }

  const recipientActor = buildRecipientActor(recipient as unknown as Record<string, unknown>)
  const recipientScopes = recipientActor.roleLevel === 3
    ? await loadActorSupervisionScopes(admin, recipientActor)
    : []
  if (!canViewSupervisionRecord(recipientActor, createEmptyManagedTeamScope(), supervisionRow, recipientScopes)) {
    return NextResponse.json({ error: "El destinatario no tiene acceso a esta boleta." }, { status: 403 })
  }

  const pdfData = buildSingleSupervisionPdfData(camelizeRow(supervisionRow))
  const pdfResult = createPdfBlob(pdfData.title, pdfData.headers, pdfData.rows, pdfData.filename)
  if (!pdfResult.ok) {
    return NextResponse.json({ error: pdfResult.error }, { status: 500 })
  }

  const message = [
    `Boleta de supervisión del puesto ${normalizeText(supervisionRow.review_post) || "sin puesto"}.`,
    `Oficial: ${normalizeText(supervisionRow.officer_name) || "sin identificar"}.`,
    `Estado: ${normalizeText(supervisionRow.status) || "sin estado"}.`,
  ].join(" ")
  const result = await sendWhatsappDocumentTemplate({
    toPhone: phone,
    message,
    document: pdfResult.blob,
    filename: pdfResult.filename,
    actionTarget: { entityType: "supervision", entityId: supervisionId },
  })

  const auditRow = {
    to_phone: phone,
    to_user_id: recipientUserId,
    message,
    context: `supervision:new:${supervisionId}`,
    status: result.ok ? "sent" : "failed",
    last_error: result.ok ? null : result.error,
    sent_at: result.ok ? new Date().toISOString() : null,
    meta_message_id: result.ok ? result.messageId : null,
    meta_status: result.ok ? result.messageStatus ?? "accepted" : "failed",
    failed_at: result.ok ? null : new Date().toISOString(),
  }
  const { error: auditError } = await admin.from("whatsapp_outbound_messages").insert(auditRow)

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 502 })
  }

  return NextResponse.json({
    ok: true,
    recipient: normalizeText(recipient.first_name) || "Destinatario",
    messageId: result.messageId,
    messageStatus: result.messageStatus ?? "accepted",
    auditRecorded: !auditError,
    warning: auditError
      ? "El documento fue enviado, pero no se pudo guardar su trazabilidad. No reintente el envío."
      : undefined,
  })
}
