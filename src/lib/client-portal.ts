import type { SupabaseClient } from "@supabase/supabase-js"
import type { AuthenticatedActor } from "@/lib/server-auth"
import { hasCustomPermission } from "@/lib/server-auth"

export type ClientPortalCatalogRow = {
  id: string
  operation_name: string
  client_name: string
}

export function escapeForIlike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&")
}

export async function loadClientPortalScope(admin: SupabaseClient, actor: AuthenticatedActor) {
  if (!hasCustomPermission(actor, "client_portal_access")) {
    return { scope: null, error: "No autorizado para el portal de clientes.", status: 403 }
  }

  const { data: assignment, error: assignmentError } = await admin
    .from("client_portal_assignments")
    .select("operation_name")
    .eq("user_id", actor.userId)
    .eq("is_active", true)
    .maybeSingle()

  if (assignmentError) {
    const message = String(assignmentError.message ?? "")
    const schemaMissing = message.toLowerCase().includes("client_portal_assignments")
    return {
      scope: null,
      error: schemaMissing
        ? "Falta aplicar supabase/add_client_portal.sql."
        : "No se pudo validar la operación asignada al cliente.",
      status: schemaMissing ? 503 : 500,
    }
  }

  const operationName = String(assignment?.operation_name ?? "").trim()
  if (!operationName) {
    return { scope: null, error: "Este usuario no tiene una operación cliente asignada.", status: 403 }
  }

  const { data: catalog, error: catalogError } = await admin
    .from("operation_catalog")
    .select("id,operation_name,client_name")
    .ilike("operation_name", escapeForIlike(operationName))
    .eq("is_active", true)
    .order("client_name", { ascending: true })

  if (catalogError) {
    return { scope: null, error: "No se pudieron cargar los puestos de la operación asignada.", status: 500 }
  }

  const posts = ((catalog ?? []) as ClientPortalCatalogRow[]).filter((row) => String(row.id ?? "").trim())
  if (posts.length === 0) {
    return { scope: null, error: "La operación asignada no tiene puestos activos.", status: 409 }
  }

  return {
    scope: {
      operationName,
      catalogIds: posts.map((row) => String(row.id)),
      postNames: posts.map((row) => String(row.client_name ?? "").trim()).filter(Boolean),
    },
    error: null,
    status: 200,
  }
}