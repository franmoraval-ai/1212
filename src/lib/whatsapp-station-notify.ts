import type { SupabaseClient } from "@supabase/supabase-js"
import type { OperationalNotificationMetadata } from "@/lib/ho-data-operational-notifications"
import { enqueueWhatsappMessageForUserId } from "@/lib/whatsapp-outbound"

function escapeForIlike(value: string) {
  return value.replace(/[%_\\]/g, (match) => `\\${match}`)
}

async function resolveOperationCatalogId(admin: SupabaseClient, operationName: string, postName: string) {
  if (operationName && postName) {
    const { data } = await admin
      .from("operation_catalog")
      .select("id")
      .ilike("operation_name", escapeForIlike(operationName))
      .ilike("client_name", escapeForIlike(postName))
      .eq("is_active", true)
      .limit(2)
    if ((data ?? []).length === 1) return String((data as { id: string }[])[0].id)
  }

  if (postName) {
    const { data } = await admin
      .from("operation_catalog")
      .select("id")
      .ilike("client_name", escapeForIlike(postName))
      .eq("is_active", true)
      .limit(2)
    if ((data ?? []).length === 1) return String((data as { id: string }[])[0].id)
  }

  return null
}

type StationAuthorizationRow = {
  officer_user_id?: string | null
  valid_from?: string | null
  valid_to?: string | null
  officer?: { role_level?: number | null; status?: string | null } | Array<{ role_level?: number | null; status?: string | null }> | null
}

function isCurrentAuthorization(row: StationAuthorizationRow, now = Date.now()) {
  const validFrom = row.valid_from ? new Date(row.valid_from).getTime() : null
  const validTo = row.valid_to ? new Date(row.valid_to).getTime() : null
  if (validFrom && Number.isFinite(validFrom) && validFrom > now) return false
  if (validTo && Number.isFinite(validTo) && validTo < now) return false

  const officer = Array.isArray(row.officer) ? row.officer[0] : row.officer
  const roleLevel = Number(officer?.role_level ?? 0)
  const status = String(officer?.status ?? "").trim().toLowerCase()
  return roleLevel >= 2 && roleLevel <= 3 && ["activo", "active"].includes(status)
}

// Notifies the station's L2/L3 owners and always includes L4 for operational visibility.
export async function notifyStationManagers(
  admin: SupabaseClient,
  input: {
    operationName?: string
    postName?: string
    message: string
    context: string
    metadata?: OperationalNotificationMetadata
  }
) {
  try {
    const operationName = String(input.operationName ?? "").trim()
    const postName = String(input.postName ?? "").trim()
    if (!postName) return { notified: 0 }

    const catalogId = await resolveOperationCatalogId(admin, operationName, postName)
    if (!catalogId) return { notified: 0 }

    const recipientIds = new Set<string>()

    const { data: assignments } = await admin
      .from("l2_account_manager_assignments")
      .select("l2_user_id,l3_user_id")
      .eq("operation_catalog_id", catalogId)
      .eq("is_active", true)

    for (const row of (assignments ?? []) as { l2_user_id?: string | null; l3_user_id?: string | null }[]) {
      if (row.l2_user_id) recipientIds.add(row.l2_user_id)
      if (row.l3_user_id) recipientIds.add(row.l3_user_id)
    }

    if (recipientIds.size === 0) {
      const { data: authorizations } = await admin
        .from("station_officer_authorizations")
        .select("officer_user_id,valid_from,valid_to,officer:officer_user_id(role_level,status)")
        .eq("operation_catalog_id", catalogId)
        .eq("is_active", true)

      for (const row of (authorizations ?? []) as StationAuthorizationRow[]) {
        if (row.officer_user_id && isCurrentAuthorization(row)) recipientIds.add(row.officer_user_id)
      }
    }

    const { data: directors } = await admin.from("users").select("id").eq("role_level", 4)
    for (const row of (directors ?? []) as { id: string }[]) recipientIds.add(row.id)

    let notified = 0
    for (const userId of recipientIds) {
      const result = input.metadata
        ? await enqueueWhatsappMessageForUserId(admin, userId, input.message, input.context, input.metadata)
        : await enqueueWhatsappMessageForUserId(admin, userId, input.message, input.context)
      if (result.queued) notified += 1
    }
    return { notified }
  } catch {
    return { notified: 0 }
  }
}
