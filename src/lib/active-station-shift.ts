import type { SupabaseClient } from "@supabase/supabase-js"
import type { StationReference } from "@/lib/stations"

export type ActiveStationShift = {
  id: string
  officerUserId: string
  officerName: string
  stationDeviceId: string
  checkInAt: string | null
}

type AttendanceRow = {
  id: string
  station_label?: string | null
  station_post_name?: string | null
  officer_user_id?: string | null
  officer_name?: string | null
  station_device_id?: string | null
  check_in_at?: string | null
}

export async function loadActiveStationShift(admin: SupabaseClient, station: StationReference) {
  const candidates = Array.from(new Set([station.key, station.postName, station.label].map((value) => String(value ?? "").trim()).filter(Boolean)))
  const { data, error } = await admin
    .from("attendance_logs")
    .select("id,station_label,station_post_name,officer_user_id,officer_name,station_device_id,check_in_at")
    .in("station_label", candidates)
    .is("check_out_at", null)
    .order("check_in_at", { ascending: false })
    .limit(10)

  if (error) return { shift: null, error }

  const row = ((data ?? []) as AttendanceRow[]).find((candidate) => {
    const stationLabel = String(candidate.station_label ?? "").trim()
    const postName = String(candidate.station_post_name ?? candidate.station_label ?? "").trim().toLowerCase()
    return stationLabel === station.key || postName === String(station.postName ?? station.label).trim().toLowerCase()
  })

  if (!row?.id) return { shift: null, error: null }
  return {
    shift: {
      id: String(row.id),
      officerUserId: String(row.officer_user_id ?? "").trim(),
      officerName: String(row.officer_name ?? "").trim(),
      stationDeviceId: String(row.station_device_id ?? "").trim(),
      checkInAt: row.check_in_at ?? null,
    } satisfies ActiveStationShift,
    error: null,
  }
}
