import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"
import { getAdminClient } from "@/lib/server-auth"
import { extractWhatsappButtonActions, extractWhatsappDeliveryStatuses, getWhatsappActionContext, selectWhatsappActionUser, verifyWhatsappWebhookSignature, WHATSAPP_ACTION_DELIVERY_STATUSES, type WhatsappButtonAction, type WhatsappDeliveryStatus } from "@/lib/whatsapp-webhook"

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const mode = String(url.searchParams.get("hub.mode") ?? "")
  const token = String(url.searchParams.get("hub.verify_token") ?? "")
  const challenge = String(url.searchParams.get("hub.challenge") ?? "")
  const expectedToken = String(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? "").trim()

  if (mode !== "subscribe" || !expectedToken || !safeEqual(token, expectedToken)) {
    return new NextResponse("Forbidden", { status: 403 })
  }

  return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } })
}

async function updateAudit(
  admin: ReturnType<typeof getAdminClient>["admin"],
  messageId: string,
  values: { status: "processed" | "ignored" | "failed"; user_id?: string | null; error?: string | null }
) {
  if (!admin) return
  await admin
    .from("whatsapp_inbound_actions")
    .update({ ...values, processed_at: new Date().toISOString() })
    .eq("message_id", messageId)
}

async function processAction(admin: NonNullable<ReturnType<typeof getAdminClient>["admin"]>, action: WhatsappButtonAction) {
  const { error: auditError } = await admin.from("whatsapp_inbound_actions").insert({
    message_id: action.messageId,
    sender_phone: action.senderPhone,
    action: action.action,
    entity_type: action.entityType,
    entity_id: action.entityId,
    payload: action,
  })

  if (auditError?.code === "23505") return
  if (auditError) throw new Error(`No se pudo auditar la respuesta: ${auditError.message}`)

  const { data: userRows, error: userError } = await admin
    .from("users")
    .select("id,first_name,email,role_level,status")
    .eq("whatsapp_phone", action.senderPhone)
    .limit(2)

  if (userError) {
    await updateAudit(admin, action.messageId, { status: "failed", error: userError.message })
    return
  }

  const activeUsers = ((userRows ?? []) as Array<Record<string, unknown>>).filter((row) => {
    const status = String(row.status ?? "").trim().toLowerCase()
    return ["activo", "active"].includes(status) && Number(row.role_level ?? 0) >= 2
  })
  let recipientUserIds: string[] = []
  if (activeUsers.length > 1) {
    const candidateIds = activeUsers.map((user) => String(user.id ?? "")).filter(Boolean)
    const { data: deliveries, error: deliveryError } = await admin
      .from("whatsapp_outbound_messages")
      .select("to_user_id")
      .eq("context", getWhatsappActionContext(action))
      .in("status", [...WHATSAPP_ACTION_DELIVERY_STATUSES])
      .in("to_user_id", candidateIds)

    if (deliveryError) {
      await updateAudit(admin, action.messageId, { status: "failed", error: deliveryError.message })
      return
    }
    recipientUserIds = ((deliveries ?? []) as Array<{ to_user_id?: string | null }>)
      .map((delivery) => String(delivery.to_user_id ?? ""))
      .filter(Boolean)
  }

  const user = selectWhatsappActionUser(activeUsers, recipientUserIds)
  if (!user) {
    await updateAudit(admin, action.messageId, {
      status: "ignored",
      error: activeUsers.length === 0 ? "No hay un usuario L2+ activo para este teléfono." : "El teléfono pertenece a más de un usuario activo.",
    })
    return
  }

  const userId = String(user.id ?? "")
  if (action.action === "ack") {
    await updateAudit(admin, action.messageId, { status: "processed", user_id: userId, error: null })
    return
  }

  const assignedName = String(user.first_name ?? user.email ?? "Responsable").trim()
  const assignedEmail = String(user.email ?? "").trim().toLowerCase()
  const updatedAt = new Date().toISOString()
  let updateQuery

  if (action.entityType === "incident") {
    updateQuery = admin
      .from("incidents")
      .update({
        status: "En curso",
        assigned_to_user_id: userId,
        assigned_to_email: assignedEmail || null,
        assigned_to_name: assignedName,
        assigned_at: updatedAt,
        assigned_by_user_id: userId,
        assigned_by_email: assignedEmail || null,
      })
      .eq("id", action.entityId)
      .neq("status", "Cerrado")
  } else if (action.entityType === "supervision_finding") {
    updateQuery = admin
      .from("supervision_findings")
      .update({ responsible_user_id: userId, status: "EN_EJECUCION", updated_at: updatedAt })
      .eq("id", action.entityId)
      .neq("status", "CERRADO")
  } else if (action.entityType === "supervision") {
    updateQuery = admin
      .from("supervision_findings")
      .update({ responsible_user_id: userId, status: "EN_EJECUCION", updated_at: updatedAt })
      .eq("supervision_id", action.entityId)
      .neq("status", "CERRADO")
  } else {
    updateQuery = admin
      .from("internal_notes")
      .update({
        status: "en_proceso",
        assigned_to_user_id: userId,
        assigned_to: assignedName,
        updated_at: updatedAt,
      })
      .eq("id", action.entityId)
      .neq("status", "resuelta")
  }

  const { data: updatedRows, error: entityError } = await updateQuery.select("id")

  if (entityError) {
    await updateAudit(admin, action.messageId, { status: "failed", user_id: userId, error: entityError.message })
    return
  }

  if (!updatedRows?.length) {
    await updateAudit(admin, action.messageId, { status: "ignored", user_id: userId, error: "El registro no existe, ya fue cerrado o no tiene hallazgos abiertos." })
    return
  }

  await updateAudit(admin, action.messageId, { status: "processed", user_id: userId, error: null })
}

async function processDeliveryStatus(
  admin: NonNullable<ReturnType<typeof getAdminClient>["admin"]>,
  delivery: WhatsappDeliveryStatus
) {
  const occurredAt = delivery.occurredAt ?? new Date().toISOString()
  const values: Record<string, unknown> = { meta_status: delivery.status }
  let eligibleStatuses: string[] | null = null

  if (delivery.status === "sent") {
    values.status = "sent"
    values.sent_at = occurredAt
    eligibleStatuses = ["pending", "claimed", "sent"]
  } else if (delivery.status === "delivered") {
    values.status = "delivered"
    values.delivered_at = occurredAt
    eligibleStatuses = ["pending", "claimed", "sent", "delivered"]
  } else if (delivery.status === "read") {
    values.status = "read"
    values.read_at = occurredAt
    eligibleStatuses = ["pending", "claimed", "sent", "delivered", "read"]
  } else {
    values.status = "failed"
    values.failed_at = occurredAt
    values.last_error = delivery.error ?? "Meta reportó que el mensaje no pudo entregarse."
  }

  let query = admin
    .from("whatsapp_outbound_messages")
    .update(values)
    .eq("meta_message_id", delivery.messageId)
  if (eligibleStatuses) query = query.in("status", eligibleStatuses)
  await query
}

export async function POST(request: Request) {
  const rawBody = await request.text()
  const signature = String(request.headers.get("x-hub-signature-256") ?? "")
  const appSecret = String(process.env.WHATSAPP_CLOUD_API_APP_SECRET ?? "").trim()
  if (!verifyWhatsappWebhookSignature(rawBody, signature, appSecret)) {
    return NextResponse.json({ error: "Firma inválida." }, { status: 401 })
  }

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido." }, { status: 400 })
  }

  const { admin, error } = getAdminClient()
  if (!admin) return NextResponse.json({ error: error ?? "Servicio no disponible." }, { status: 500 })

  try {
    const deliveryStatuses = extractWhatsappDeliveryStatuses(payload)
    for (const delivery of deliveryStatuses) await processDeliveryStatus(admin, delivery)
    const actions = extractWhatsappButtonActions(payload)
    for (const action of actions) await processAction(admin, action)
    return NextResponse.json({ received: true })
  } catch (nextError) {
    return NextResponse.json({ error: nextError instanceof Error ? nextError.message : "No se pudo procesar el webhook." }, { status: 503 })
  }
}