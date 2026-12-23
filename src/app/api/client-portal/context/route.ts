import { NextResponse } from "next/server"
import { loadClientPortalScope } from "@/lib/client-portal"
import { getAuthenticatedActor } from "@/lib/server-auth"

const RECORD_LIMIT = 500

type SupervisionRow = {
  id: string
  created_at?: string | null
  event_occurred_at?: string | null
  operation_name?: string | null
  review_post?: string | null
  officer_name?: string | null
  status?: string | null
  type?: string | null
  observations?: string | null
}

type RoundRow = {
  id: string
  created_at?: string | null
  started_at?: string | null
  ended_at?: string | null
  round_name?: string | null
  post_name?: string | null
  officer_name?: string | null
  status?: string | null
  checkpoints_total?: number | null
  checkpoints_completed?: number | null
}

type AttendanceRow = {
  id: string
  station_post_name?: string | null
  officer_name?: string | null
  check_in_at?: string | null
  check_out_at?: string | null
  worked_minutes?: number | null
}

type CatalogPostRow = {
  id: string
  client_name?: string | null
}

const COSTA_RICA_OFFSET = "-06:00"
const DAY_MS = 24 * 60 * 60 * 1000

function resolveDays(value: string | null) {
  const parsed = Number(value ?? 30)
  return Math.min(90, Math.max(1, Number.isFinite(parsed) ? Math.round(parsed) : 30))
}

function getCostaRicaDateValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function addDateDays(value: string, amount: number) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10)
}

function isValidDateValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return addDateDays(value, 0) === value
}

function resolveDateRange(searchParams: URLSearchParams) {
  const requestedFrom = searchParams.get("from")?.trim() ?? ""
  const requestedTo = searchParams.get("to")?.trim() ?? ""
  const today = getCostaRicaDateValue()

  if (requestedFrom || requestedTo) {
    if (!isValidDateValue(requestedFrom) || !isValidDateValue(requestedTo)) {
      return { error: "Seleccione un rango de fechas válido." }
    }
    if (requestedFrom > requestedTo) return { error: "La fecha inicial no puede ser posterior a la fecha final." }
    if (requestedTo > today) return { error: "La fecha final no puede estar en el futuro." }

    const inclusiveDays = Math.round((Date.parse(`${requestedTo}T00:00:00Z`) - Date.parse(`${requestedFrom}T00:00:00Z`)) / DAY_MS) + 1
    if (inclusiveDays > 90) return { error: "El rango máximo permitido es de 90 días." }

    return {
      fromDate: requestedFrom,
      toDate: requestedTo,
      fromIso: `${requestedFrom}T00:00:00${COSTA_RICA_OFFSET}`,
      toExclusiveIso: `${addDateDays(requestedTo, 1)}T00:00:00${COSTA_RICA_OFFSET}`,
      days: inclusiveDays,
    }
  }

  const days = resolveDays(searchParams.get("days"))
  const fromDate = addDateDays(today, -(days - 1))
  return {
    fromDate,
    toDate: today,
    fromIso: `${fromDate}T00:00:00${COSTA_RICA_OFFSET}`,
    toExclusiveIso: `${addDateDays(today, 1)}T00:00:00${COSTA_RICA_OFFSET}`,
    days,
  }
}

function computeWorkedMinutes(row: AttendanceRow) {
  const explicit = Number(row.worked_minutes ?? 0)
  if (Number.isFinite(explicit) && explicit > 0) return explicit
  const start = row.check_in_at ? new Date(row.check_in_at).getTime() : Number.NaN
  const end = row.check_out_at ? new Date(row.check_out_at).getTime() : Number.NaN
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 60000) : 0
}

export async function GET(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) return NextResponse.json({ error: error ?? "No autenticado." }, { status })

  const scopeResult = await loadClientPortalScope(admin, actor)
  if (!scopeResult.scope) {
    return NextResponse.json({ error: scopeResult.error }, { status: scopeResult.status })
  }

  const range = resolveDateRange(new URL(request.url).searchParams)
  if (range.error || !range.fromIso || !range.toExclusiveIso || !range.fromDate || !range.toDate || !range.days) {
    return NextResponse.json({ error: range.error ?? "Rango de fechas inválido." }, { status: 400 })
  }
  const { operationName, catalogIds, postNames } = scopeResult.scope
  const { data: matchingCatalogRows, error: matchingCatalogError } = await admin
    .from("operation_catalog")
    .select("client_name,operation_name")
    .in("client_name", postNames)
    .limit(1000)

  if (matchingCatalogError) {
    return NextResponse.json({ error: "No se pudo validar el alcance exclusivo de los puestos." }, { status: 500 })
  }
  if ((matchingCatalogRows ?? []).length >= 1000) {
    return NextResponse.json({ error: "No se pudo validar el alcance exclusivo de los puestos." }, { status: 500 })
  }

  const normalizedOperationName = operationName.trim().toLowerCase()
  const sharedPostNames = new Set(
    (matchingCatalogRows ?? [])
      .filter((row) => String(row.operation_name ?? "").trim().toLowerCase() !== normalizedOperationName)
      .map((row) => String(row.client_name ?? "").trim())
      .filter(Boolean)
  )

  if (sharedPostNames.size > 0) {
    return NextResponse.json(
      { error: "La operación comparte nombres de puesto con otra operación y no se puede separar el historial con seguridad." },
      { status: 409 }
    )
  }

  const [supervisionsResult, roundsResult, attendanceResult, openShiftsResult] = await Promise.all([
    admin
      .from("supervisions")
      .select("id,created_at,event_occurred_at,operation_name,review_post,officer_name,status,type,observations,operation_catalog_id")
      .in("operation_catalog_id", catalogIds)
      .gte("created_at", range.fromIso)
      .lt("created_at", range.toExclusiveIso)
      .order("created_at", { ascending: false })
      .limit(RECORD_LIMIT + 1),
    admin
      .from("round_reports")
      .select("id,created_at,started_at,ended_at,round_name,post_name,officer_name,status,checkpoints_total,checkpoints_completed")
      .in("post_name", postNames)
      .gte("created_at", range.fromIso)
      .lt("created_at", range.toExclusiveIso)
      .order("created_at", { ascending: false })
      .limit(RECORD_LIMIT + 1),
    admin
      .from("attendance_logs")
      .select("id,station_post_name,officer_name,check_in_at,check_out_at,worked_minutes")
      .in("station_post_name", postNames)
      .gte("check_in_at", range.fromIso)
      .lt("check_in_at", range.toExclusiveIso)
      .order("check_in_at", { ascending: false })
      .limit(RECORD_LIMIT + 1),
    admin
      .from("attendance_logs")
      .select("id,station_post_name,station_label,officer_name,check_in_at,check_out_at")
      .in("station_post_name", postNames)
      .is("check_out_at", null)
      .order("check_in_at", { ascending: false })
      .limit(RECORD_LIMIT + 1),
  ])

  const queryError = supervisionsResult.error ?? roundsResult.error ?? attendanceResult.error ?? openShiftsResult.error
  if (queryError) {
    return NextResponse.json({ error: "No se pudo cargar la información de la operación cliente." }, { status: 500 })
  }

  const supervisionsTruncated = (supervisionsResult.data?.length ?? 0) > RECORD_LIMIT
  const roundsTruncated = (roundsResult.data?.length ?? 0) > RECORD_LIMIT
  const attendanceTruncated = (attendanceResult.data?.length ?? 0) > RECORD_LIMIT
  const supervisions = ((supervisionsResult.data ?? []).slice(0, RECORD_LIMIT) as SupervisionRow[]).map((row) => ({
    id: String(row.id),
    occurredAt: row.event_occurred_at ?? row.created_at ?? null,
    postName: String(row.review_post ?? ""),
    officerName: String(row.officer_name ?? ""),
    status: String(row.status ?? ""),
    type: String(row.type ?? ""),
    observations: String(row.observations ?? ""),
  }))
  const rounds = ((roundsResult.data ?? []).slice(0, RECORD_LIMIT) as RoundRow[]).map((row) => ({
    id: String(row.id),
    occurredAt: row.started_at ?? row.created_at ?? null,
    endedAt: row.ended_at ?? null,
    roundName: String(row.round_name ?? ""),
    postName: String(row.post_name ?? ""),
    officerName: String(row.officer_name ?? ""),
    status: String(row.status ?? ""),
    checkpointsTotal: Number(row.checkpoints_total ?? 0),
    checkpointsCompleted: Number(row.checkpoints_completed ?? 0),
  }))
  const attendance = ((attendanceResult.data ?? []).slice(0, RECORD_LIMIT) as AttendanceRow[]).map((row) => ({
    id: String(row.id),
    postName: String(row.station_post_name ?? ""),
    officerName: String(row.officer_name ?? ""),
    checkInAt: row.check_in_at ?? null,
    checkOutAt: row.check_out_at ?? null,
    workedMinutes: computeWorkedMinutes(row),
  }))
  const openShiftByPost = new Map<string, AttendanceRow & { station_label?: string | null }>()
  for (const row of (openShiftsResult.data ?? []) as Array<AttendanceRow & { station_label?: string | null }>) {
    const postName = String(row.station_post_name ?? row.station_label ?? "").trim()
    if (!postName || openShiftByPost.has(postName)) continue
    openShiftByPost.set(postName, row)
  }
  const postCoverage = postNames.map((postName) => {
    const openShift = openShiftByPost.get(postName)
    return {
      postName,
      officerName: String(openShift?.officer_name ?? ""),
      checkInAt: openShift?.check_in_at ?? null,
      status: openShift ? "EN_TURNO" : "SIN_OFICIAL",
    }
  })

  const checkpointsTotal = rounds.reduce((sum, row) => sum + row.checkpointsTotal, 0)
  const checkpointsCompleted = rounds.reduce((sum, row) => sum + row.checkpointsCompleted, 0)
  const coveredPosts = new Set(attendance.map((row) => row.postName).filter(Boolean))

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    warnings: [
      ...(supervisionsTruncated ? ["El período contiene más de 500 supervisiones; se muestran las más recientes."] : []),
      ...(roundsTruncated ? ["El período contiene más de 500 rondas; se muestran las más recientes."] : []),
      ...(attendanceTruncated ? ["El período contiene más de 500 turnos; se muestran los más recientes."] : []),
    ],
    windowDays: range.days,
    dateRange: { from: range.fromDate, to: range.toDate },
    operation: { name: operationName, posts: postNames },
    summary: {
      supervisions: supervisions.length,
      rounds: rounds.length,
      roundCompliance: checkpointsTotal > 0 ? Math.round((checkpointsCompleted / checkpointsTotal) * 100) : 0,
      completedShifts: attendance.filter((row) => Boolean(row.checkOutAt)).length,
      openShifts: postCoverage.filter((row) => row.status === "EN_TURNO").length,
      coveredPosts: postCoverage.filter((row) => row.status === "EN_TURNO").length,
      totalPosts: postNames.length,
      workedHours: Math.round((attendance.reduce((sum, row) => sum + row.workedMinutes, 0) / 60) * 10) / 10,
    },
    supervisions,
    rounds,
    attendance,
    postCoverage,
  })
}