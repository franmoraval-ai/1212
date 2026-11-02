import type { SupabaseClient } from "@supabase/supabase-js"
import {
  recordOperationalNotification,
  type OperationalNotificationMetadata,
} from "@/lib/ho-data-operational-notifications"
import { isWhatsappCloudApiConfigured, sendWhatsappTemplateAlert, type WhatsappActionTarget } from "@/lib/whatsapp-cloud-api"

export function normalizeWhatsappPhone(value: unknown) {
  return String(value ?? "").replace(/[^0-9]/g, "")
}

function getWhatsappActionTarget(context: string | undefined): WhatsappActionTarget | undefined {
  const normalized = String(context ?? "").trim()
  const patterns: Array<[RegExp, WhatsappActionTarget["entityType"]]> = [
    [/^internal-note:new:([0-9a-f-]{36})$/i, "internal_note"],
    [/^incident:new:([0-9a-f-]{36})$/i, "incident"],
    [/^supervision:new:([0-9a-f-]{36})$/i, "supervision"],
    [/^supervision-finding:([0-9a-f-]{36})$/i, "supervision_finding"],
  ]

  for (const [pattern, entityType] of patterns) {
    const match = normalized.match(pattern)
    if (match) return { entityType, entityId: match[1].toLowerCase() }
  }
  return undefined
}

type EnqueueResult =
  | { queued: true }
  | { queued: false; reason: "no-phone" | "insert-error" | "no-user" | "user-lookup-failed" | "not-configured" | "send-failed"; error?: string }

function isDeliveryTrackingSchemaError(error: { code?: string; message?: string }) {
  const message = String(error.message ?? "").toLowerCase()
  return ["PGRST204", "42703"].includes(String(error.code ?? ""))
    && ["meta_message_id", "meta_status", "failed_at"].some((column) => message.includes(column))
}

// Sends immediately via the official WhatsApp Cloud API (no persistent bot session needed) and logs the
// outcome in whatsapp_outbound_messages as an audit trail. Never throws: notification delivery must not
// break the primary flow (incident/finding/note creation) that triggers it.
export async function enqueueWhatsappMessage(
  admin: SupabaseClient,
  input: {
    toUserId?: string | null
    toPhone?: string | null
    message: string
    context?: string
    metadata?: OperationalNotificationMetadata
  }
): Promise<EnqueueResult> {
  try {
    const phone = normalizeWhatsappPhone(input.toPhone)
    if (!phone || phone.length < 8) return { queued: false, reason: "no-phone" }

    if (!isWhatsappCloudApiConfigured()) {
      await admin.from("whatsapp_outbound_messages").insert({
        to_phone: phone,
        to_user_id: input.toUserId || null,
        message: input.message,
        context: input.context ?? null,
        status: "failed",
        last_error: "WhatsApp Cloud API no configurado.",
      })
      return { queued: false, reason: "not-configured" }
    }

    const result = await sendWhatsappTemplateAlert(phone, input.message, getWhatsappActionTarget(input.context))

    const sentAt = result.ok ? new Date().toISOString() : null
    const auditRow = {
      to_phone: phone,
      to_user_id: input.toUserId || null,
      message: input.message,
      context: input.context ?? null,
      status: result.ok ? "sent" : "failed",
      last_error: result.ok ? null : result.error,
      sent_at: sentAt,
      meta_message_id: result.ok ? result.messageId : null,
      meta_status: result.ok ? result.messageStatus ?? "accepted" : "failed",
      failed_at: result.ok ? null : new Date().toISOString(),
    }
    const { error: auditError } = await admin.from("whatsapp_outbound_messages").insert(auditRow)
    if (auditError) {
      if (!isDeliveryTrackingSchemaError(auditError)) {
        return { queued: false, reason: "insert-error", error: auditError.message }
      }
      const { meta_message_id: _messageId, meta_status: _metaStatus, failed_at: _failedAt, ...legacyAuditRow } = auditRow
      const { error: legacyAuditError } = await admin.from("whatsapp_outbound_messages").insert(legacyAuditRow)
      if (legacyAuditError) {
        return { queued: false, reason: "insert-error", error: legacyAuditError.message }
      }
    }

    if (!result.ok) return { queued: false, reason: "send-failed", error: result.error }

    if (result.messageId && sentAt) {
      const monitoring = await recordOperationalNotification({
        whatsappMessageId: result.messageId,
        messageText: input.message,
        recipientPhone: phone,
        sentAt,
        ...input.metadata,
      })
      if (!monitoring.ok) {
        console.warn("No se pudo registrar el aviso en HO Data", {
          whatsappMessageId: result.messageId,
          error: monitoring.error,
        })
      }
    }

    return { queued: true }
  } catch (error) {
    return { queued: false, reason: "insert-error", error: error instanceof Error ? error.message : "unknown" }
  }
}

export async function enqueueWhatsappMessageForUserId(
  admin: SupabaseClient,
  userId: string,
  message: string,
  context?: string,
  metadata?: OperationalNotificationMetadata
): Promise<EnqueueResult> {
  try {
    const normalizedUserId = String(userId ?? "").trim()
    if (!normalizedUserId) return { queued: false, reason: "no-user" }

    const { data, error } = await admin
      .from("users")
      .select("id,first_name,email,whatsapp_phone")
      .eq("id", normalizedUserId)
      .maybeSingle()

    if (error || !data) return { queued: false, reason: "user-lookup-failed" }

    return enqueueWhatsappMessage(admin, {
      toUserId: normalizedUserId,
      toPhone: (data as { whatsapp_phone?: string | null }).whatsapp_phone,
      message,
      context,
      metadata: {
        ...metadata,
        recipientName:
          metadata?.recipientName
          || String((data as { first_name?: string | null }).first_name ?? "").trim()
          || String((data as { email?: string | null }).email ?? "").trim()
          || null,
      },
    })
  } catch (error) {
    return { queued: false, reason: "user-lookup-failed", error: error instanceof Error ? error.message : "unknown" }
  }
}
