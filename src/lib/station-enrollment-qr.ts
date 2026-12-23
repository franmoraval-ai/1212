export function parseStationEnrollmentQr(rawValue: string, currentOrigin: string) {
  const value = String(rawValue ?? "").trim()
  if (!value) return null

  try {
    const origin = new URL(currentOrigin).origin
    const url = value.startsWith("/")
      ? new URL(value, origin)
      : new URL(value)

    if (url.origin !== origin || url.pathname !== "/station-enroll") return null

    const token = String(url.searchParams.get("token") ?? "").trim()
    if (!token || token.length > 512) return null

    return `/station-enroll?token=${encodeURIComponent(token)}`
  } catch {
    return null
  }
}
