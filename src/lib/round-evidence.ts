export type RoundCheckpointDefinition = {
  name?: string
  qrCodes?: unknown
  qr_codes?: unknown
  nfcCodes?: unknown
  nfc_codes?: unknown
  lat?: unknown
  lng?: unknown
}

export function normalizeRoundCheckpointDefinitions(value: unknown): RoundCheckpointDefinition[] {
  const fromItems = (items: unknown[]) => items.filter(
    (item) => Boolean(item) && typeof item === "object"
  ) as RoundCheckpointDefinition[]

  if (Array.isArray(value)) return fromItems(value)
  if (typeof value === "string") {
    try {
      return normalizeRoundCheckpointDefinitions(JSON.parse(value))
    } catch {
      return []
    }
  }
  if (value && typeof value === "object") {
    const wrapped = value as { checkpoints?: unknown }
    if (Array.isArray(wrapped.checkpoints)) return fromItems(wrapped.checkpoints)
    return fromItems(Object.values(value))
  }
  return []
}

export function normalizeCheckpointToken(value: unknown) {
  return String(value ?? "").trim().toLowerCase()
}

export function getCheckpointTokens(checkpoint: RoundCheckpointDefinition) {
  const raw = [
    checkpoint.qrCodes,
    checkpoint.qr_codes,
    checkpoint.nfcCodes,
    checkpoint.nfc_codes,
  ]
  return Array.from(new Set(
    raw
      .flatMap((value) => Array.isArray(value) ? value : [])
      .map(normalizeCheckpointToken)
      .filter(Boolean)
  ))
}

export function resolveRoundCheckpoint(checkpoints: unknown, checkpointId: string, token: string) {
  const definitions = normalizeRoundCheckpointDefinitions(checkpoints)
  const normalizedId = String(checkpointId ?? "").trim()
  const normalizedToken = normalizeCheckpointToken(token)
  for (let index = 0; index < definitions.length; index += 1) {
    const checkpoint = definitions[index]
    const canonicalId = `cp-${index + 1}`
    if (normalizedId !== canonicalId) continue
    return {
      index,
      checkpointId: canonicalId,
      checkpointName: String(checkpoint.name ?? `Punto ${index + 1}`).trim(),
      lat: Number(checkpoint.lat),
      lng: Number(checkpoint.lng),
      tokenMatches: !normalizedToken ? false : getCheckpointTokens(checkpoint).includes(normalizedToken),
    }
  }
  return null
}

export function haversineDistanceMeters(
  left: { lat: number; lng: number },
  right: { lat: number; lng: number }
) {
  const earthRadiusMeters = 6_371_000
  const toRadians = (value: number) => value * Math.PI / 180
  const deltaLat = toRadians(right.lat - left.lat)
  const deltaLng = toRadians(right.lng - left.lng)
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(toRadians(left.lat))
    * Math.cos(toRadians(right.lat))
    * Math.sin(deltaLng / 2) ** 2
  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}
