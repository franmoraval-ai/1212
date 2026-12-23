import { NextResponse } from "next/server"
import { getAuthenticatedActor, isDirector } from "@/lib/server-auth"
import { resolveStationReference } from "@/lib/stations"
import { isOfficerAuthorizedForStation } from "@/lib/station-officer-authorizations"
import { isStationProfilesSchemaMissing, loadStationProfileForStation } from "@/lib/station-profiles"
import { validateStationDevice } from "@/lib/station-devices"
import { loadActiveStationShift } from "@/lib/active-station-shift"

const ROUND_REPORT_COMPAT_COLUMNS = ["supervisor_name", "supervisor_id"] as const

function normalizeText(value: unknown) {
  return String(value ?? "").trim()
}

function hasCompatColumnError(message?: string) {
  const normalized = String(message ?? "").toLowerCase()
  return ROUND_REPORT_COMPAT_COLUMNS.some((column) => normalized.includes(column))
}

function stripCompatColumns<TRecord extends Record<string, unknown>>(row: TRecord) {
  const next = { ...row }
  for (const column of ROUND_REPORT_COMPAT_COLUMNS) {
    delete next[column]
  }
  return next
}

export async function POST(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const row: Record<string, unknown> = {
      ...body,
      officer_id: actor.uid,
    }

    if (!normalizeText(row.round_name) || !normalizeText(row.post_name)) {
      return NextResponse.json({ error: "Nombre de ronda y puesto son obligatorios." }, { status: 400 })
    }

    if (Number(actor.roleLevel ?? 0) <= 1) {
      const requestedAttendanceLogId = normalizeText(row.attendance_log_id)
      const station = resolveStationReference({ assigned: actor.assigned, stationLabel: row.post_name })
      const authorization = await isOfficerAuthorizedForStation(admin, actor.userId, station)
      if (!authorization.ok) {
        return NextResponse.json({ error: "No se pudo validar el puesto para guardar la boleta." }, { status: authorization.source === "schema-missing" ? 503 : 500 })
      }
      if (!authorization.isAuthorized) {
        return NextResponse.json({ error: "La boleta no pertenece a un puesto autorizado para este dispositivo." }, { status: 403 })
      }

      const stationProfile = await loadStationProfileForStation(admin, station)
      if (!stationProfile.ok) {
        const schemaMissing = isStationProfilesSchemaMissing(String(stationProfile.error ?? ""))
        return NextResponse.json({ error: schemaMissing ? "Aplique la migración de puestos L1 antes de guardar boletas." : "No se pudo validar el puesto de la boleta." }, { status: schemaMissing ? 503 : 500 })
      }
      if (!stationProfile.record?.isEnabled || !stationProfile.record.catalogIsActive) {
        return NextResponse.json({ error: "El puesto no está habilitado para guardar boletas L1." }, { status: 403 })
      }

      const deviceValidation = await validateStationDevice(admin, request, stationProfile.record.operationCatalogId)
      if (!deviceValidation.ok || !deviceValidation.device) {
        return NextResponse.json({ error: deviceValidation.error }, { status: deviceValidation.status })
      }

      const activeShiftResult = await loadActiveStationShift(admin, station)
      if (activeShiftResult.error) return NextResponse.json({ error: "No se pudo validar el turno activo de la boleta." }, { status: 500 })
      if (!activeShiftResult.shift?.officerUserId) {
        return NextResponse.json({ error: "No hay un oficial en turno para guardar la boleta." }, { status: 409 })
      }
      if (!requestedAttendanceLogId) {
        return NextResponse.json({ error: "Falta identificar el turno activo de la boleta." }, { status: 400 })
      }
      if (requestedAttendanceLogId && requestedAttendanceLogId !== activeShiftResult.shift.id) {
        return NextResponse.json({ error: "El turno activo cambió antes de guardar la boleta. El registro pertenece al turno anterior." }, { status: 409 })
      }
      if (activeShiftResult.shift.stationDeviceId !== deviceValidation.device.id) {
        return NextResponse.json({ error: "El turno activo pertenece a otro dispositivo." }, { status: 403 })
      }

      row.officer_id = activeShiftResult.shift.officerUserId
      row.officer_name = activeShiftResult.shift.officerName
      row.attendance_log_id = activeShiftResult.shift.id
      row.station_device_id = deviceValidation.device.id
      row.device_user_id = actor.uid
    }

    let { error: insertError } = await admin.from("round_reports").insert(row)
    let warning: string | null = null

    if (insertError && hasCompatColumnError(insertError.message)) {
      const fallback = await admin.from("round_reports").insert(stripCompatColumns(row))
      insertError = fallback.error
      if (!insertError) {
        warning = "La boleta se guardó sin supervisor_name/supervisor_id porque esas columnas aún no existen en la base."
      }
    }

    if (insertError) {
      return NextResponse.json({ error: String(insertError.message ?? "No se pudo guardar la boleta.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true, warning })
  } catch {
    return NextResponse.json({ error: "Error inesperado guardando boleta." }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo L4 puede administrar boletas de ronda." }, { status: 403 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const payload = { ...body }
    delete payload.id
    if (Object.keys(payload).length === 0) {
      return NextResponse.json({ error: "No hay cambios para aplicar." }, { status: 400 })
    }

    let { error: updateError } = await admin.from("round_reports").update(payload).eq("id", id)
    let warning: string | null = null

    if (updateError && hasCompatColumnError(updateError.message)) {
      const fallback = await admin.from("round_reports").update(stripCompatColumns(payload)).eq("id", id)
      updateError = fallback.error
      if (!updateError) {
        warning = "La boleta se actualizó sin supervisor_name/supervisor_id porque esas columnas aún no existen en la base."
      }
    }

    if (updateError) {
      return NextResponse.json({ error: String(updateError.message ?? "No se pudo actualizar la boleta.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true, warning })
  } catch {
    return NextResponse.json({ error: "Error inesperado actualizando boleta." }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const { admin, actor, error, status } = await getAuthenticatedActor(request)
  if (!admin || !actor) {
    return NextResponse.json({ error: error ?? "No autenticado." }, { status })
  }

  if (!isDirector(actor)) {
    return NextResponse.json({ error: "Solo L4 puede administrar boletas de ronda." }, { status: 403 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = normalizeText(body.id)
    if (!id) {
      return NextResponse.json({ error: "Falta id." }, { status: 400 })
    }

    const { error: deleteError } = await admin.from("round_reports").delete().eq("id", id)
    if (deleteError) {
      return NextResponse.json({ error: String(deleteError.message ?? "No se pudo eliminar la boleta.") }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Error inesperado eliminando boleta." }, { status: 500 })
  }
}
