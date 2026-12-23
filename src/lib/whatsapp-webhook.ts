import { createHmac, timingSafeEqual } from "node:crypto"

export type WhatsappButtonAction = {
  messageId: string
  senderPhone: string
  action: "ack" | "assume"
  entityType: "internal_note" | "incident" | "supervision" | "supervision_finding"
  entityId: string
}

export type WhatsappDeliveryStatus = {
  messageId: string
  status: "sent" | "delivered" | "read" | "failed"
  occurredAt: string | null
  error: string | null
}

export const WHATSAPP_ACTION_DELIVERY_STATUSES = ["sent", "delivered", "read"] as const

export type WhatsappActionUser = Record<string, unknown> & { id?: unknown }

export function getWhatsappActionContext(action: Pick<WhatsappButtonAction, "entityType" | "entityId">) {
  if (action.entityType === "internal_note") return `internal-note:new:${action.entityId}`
  if (action.entityType === "incident") return `incident:new:${action.entityId}`
  if (action.entityType === "supervision") return `supervision:new:${action.entityId}`
  return `supervision-finding:${action.entityId}`
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

export function verifyWhatsappWebhookSignature(rawBody: string, signature: string, appSecret: string) {
  const provided = readString(signature)
  const secret = readString(appSecret)
  if (!provided.startsWith("sha256=") || !secret) return false

  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`
  const providedBuffer = Buffer.from(provided)
  const expectedBuffer = Buffer.from(expected)
  return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer)
}

export function selectWhatsappActionUser(users: WhatsappActionUser[], recipientUserIds: string[] = []) {
  if (users.length === 1) return users[0]
  if (users.length === 0 || recipientUserIds.length === 0) return null

  const recipientIds = new Set(recipientUserIds)
  const recipients = users.filter((user) => recipientIds.has(String(user.id ?? "")))
  return recipients.length === 1 ? recipients[0] : null
}

export function extractWhatsappButtonActions(payload: unknown): WhatsappButtonAction[] {
  const root = payload as { entry?: Array<{ changes?: Array<{ value?: { messages?: unknown[] } }> }> }
  const actions: WhatsappButtonAction[] = []

  for (const entry of root?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const rawMessage of change.value?.messages ?? []) {
        const message = rawMessage as {
          id?: unknown
          from?: unknown
          type?: unknown
          button?: { payload?: unknown }
          interactive?: { button_reply?: { id?: unknown } }
        }
        const payloadId = message.type === "button"
          ? readString(message.button?.payload)
          : readString(message.interactive?.button_reply?.id)
        const typedMatch = payloadId.match(/^(ack|assume):(internal_note|incident|supervision|supervision_finding):([0-9a-f-]{36})$/i)
        const legacyMatch = payloadId.match(/^(ack|assume):([0-9a-f-]{36})$/i)
        const messageId = readString(message.id)
        const senderPhone = readString(message.from).replace(/[^0-9]/g, "")
        if ((!typedMatch && !legacyMatch) || !messageId || !senderPhone) continue

        actions.push({
          messageId,
          senderPhone,
          action: (typedMatch?.[1] ?? legacyMatch?.[1] ?? "").toLowerCase() as WhatsappButtonAction["action"],
          entityType: (typedMatch?.[2]?.toLowerCase() ?? "internal_note") as WhatsappButtonAction["entityType"],
          entityId: (typedMatch?.[3] ?? legacyMatch?.[2] ?? "").toLowerCase(),
        })
      }
    }
  }

  return actions
}

export function extractWhatsappDeliveryStatuses(payload: unknown): WhatsappDeliveryStatus[] {
  const root = payload as { entry?: Array<{ changes?: Array<{ value?: { statuses?: unknown[] } }> }> }
  const statuses: WhatsappDeliveryStatus[] = []

  for (const entry of root?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const rawStatus of change.value?.statuses ?? []) {
        const statusRow = rawStatus as {
          id?: unknown
          status?: unknown
          timestamp?: unknown
          errors?: Array<{ code?: unknown; title?: unknown; message?: unknown; error_data?: { details?: unknown } }>
        }
        const messageId = readString(statusRow.id)
        const status = readString(statusRow.status).toLowerCase()
        if (!messageId || !["sent", "delivered", "read", "failed"].includes(status)) continue

        const timestampSeconds = Number(statusRow.timestamp)
        const occurredAt = Number.isFinite(timestampSeconds) && timestampSeconds > 0
          ? new Date(timestampSeconds * 1000).toISOString()
          : null
        const firstError = statusRow.errors?.[0]
        const error = firstError
          ? readString(firstError.error_data?.details)
            || readString(firstError.message)
            || readString(firstError.title)
            || (firstError.code == null ? "" : String(firstError.code))
          : null

        statuses.push({
          messageId,
          status: status as WhatsappDeliveryStatus["status"],
          occurredAt,
          error: error || null,
        })
      }
    }
  }

  return statuses
}