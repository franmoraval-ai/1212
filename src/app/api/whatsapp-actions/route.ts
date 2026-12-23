import { NextResponse } from "next/server"
import { getAuthenticatedActor, isDirector } from "@/lib/server-auth"
import { WHATSAPP_ACTION_DELIVERY_STATUSES } from "@/lib/whatsapp-webhook"

const AREA_TYPES = {
  incidents: "incident",
  "internal-notes": "internal_note",
  supervision: "supervision",
  "supervision-findings": "supervision_finding",
} as const

type Area = keyof typeof AREA_TYPES

function getContextEntityId(context: unknown, area: Area) {
  const value = String(context ?? "").trim()
  const patterns: Record<Area, RegExp> = {
    incidents: /^incident:new:([0-9a-f-]{36})$/i,
    "internal-notes": /^internal-note:new:([0-9a-f-]{36})$/i,
    supervision: /^supervision:new:([0-9a-f-]{36})$/i,
    "supervision-findings": /^supervision-finding:([0-9a-f-]{36})$/i,
  }
  return value.match(patterns[area])?.[1]?.toLowerCase() ?? ""
}

function isMissingActionsTable(error: { code?: string; message?: string } | null) {
  const message = String(error?.message ?? "").toLowerCase()
  return error?.code === "42P01" || error?.code === "PGRST205" || message.includes("whatsapp_inbound_actions") && message.includes("not find")
}

export async function GET(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  if (Number(actor.roleLevel ?? 0) < 2) {
    return NextResponse.json({ actions: [] })
  }

  const area = new URL(request.url).searchParams.get("area") as Area | null
  if (!area || !(area in AREA_TYPES)) {
    return NextResponse.json({ error: "Área de WhatsApp no válida." }, { status: 400 })
  }

  let allowedEntityIds: Set<string> | null = null
  if (!isDirector(actor)) {
    const { data: deliveries, error: deliveriesError } = await admin
      .from("whatsapp_outbound_messages")
      .select("context")
      .eq("to_user_id", actor.userId)
      .in("status", [...WHATSAPP_ACTION_DELIVERY_STATUSES])
      .order("created_at", { ascending: false })
      .limit(1000)

    if (deliveriesError) {
      return NextResponse.json({ error: "No se pudo validar el alcance de las alertas." }, { status: 500 })
    }
    allowedEntityIds = new Set(
      (deliveries ?? []).map((delivery) => getContextEntityId(delivery.context, area)).filter(Boolean)
    )
    if (allowedEntityIds.size === 0) return NextResponse.json({ actions: [] })
  }

  let actionsQuery = admin
    .from("whatsapp_inbound_actions")
    .select("id,entity_id,user_id,action,status,error,created_at,processed_at")
    .eq("entity_type", AREA_TYPES[area])
    .order("created_at", { ascending: false })
    .limit(100)

  if (allowedEntityIds) actionsQuery = actionsQuery.in("entity_id", Array.from(allowedEntityIds))
  const { data: actions, error: actionsError } = await actionsQuery
  if (actionsError) {
    if (isMissingActionsTable(actionsError)) return NextResponse.json({ actions: [] })
    return NextResponse.json({ error: "No se pudieron cargar las respuestas de WhatsApp." }, { status: 500 })
  }

  const userIds = Array.from(new Set((actions ?? []).map((action) => String(action.user_id ?? "")).filter(Boolean)))
  const usersById = new Map<string, { name: string; roleLevel: number | null }>()
  if (userIds.length > 0) {
    const { data: users, error: usersError } = await admin
      .from("users")
      .select("id,first_name,email,role_level")
      .in("id", userIds)
    if (usersError) return NextResponse.json({ error: "No se pudieron identificar las respuestas." }, { status: 500 })
    for (const user of users ?? []) {
      usersById.set(String(user.id), {
        name: String(user.first_name ?? user.email ?? "Usuario").trim(),
        roleLevel: Number.isFinite(Number(user.role_level)) ? Number(user.role_level) : null,
      })
    }
  }

  return NextResponse.json({
    actions: (actions ?? []).map((action) => {
      const user = usersById.get(String(action.user_id ?? ""))
      return {
        id: String(action.id ?? ""),
        entityId: String(action.entity_id ?? ""),
        action: String(action.action ?? ""),
        status: String(action.status ?? ""),
        error: String(action.error ?? ""),
        userName: user?.name ?? "Sin identificar",
        roleLevel: user?.roleLevel ?? null,
        createdAt: action.created_at ?? null,
        processedAt: action.processed_at ?? null,
      }
    }),
  })
}