import { describe, expect, it } from "vitest"
import { haversineDistanceMeters, resolveRoundCheckpoint } from "../round-evidence"

const checkpoints = [{
  name: "Entrada",
  lat: 9.9281,
  lng: -84.0907,
  nfcCodes: ["NFC-A", "nfc-a"],
  qrCodes: ["QR-A"],
}]

describe("round evidence", () => {
  it("validates checkpoint identity and configured token", () => {
    expect(resolveRoundCheckpoint(checkpoints, "cp-1", "NFC-A")).toMatchObject({
      checkpointId: "cp-1",
      checkpointName: "Entrada",
      tokenMatches: true,
    })
    expect(resolveRoundCheckpoint(checkpoints, "cp-1", "FORGED")?.tokenMatches).toBe(false)
    expect(resolveRoundCheckpoint(checkpoints, "cp-9", "NFC-A")).toBeNull()
  })

  it("computes geofence distance deterministically", () => {
    expect(haversineDistanceMeters(
      { lat: 9.9281, lng: -84.0907 },
      { lat: 9.9281, lng: -84.0907 }
    )).toBe(0)
    expect(haversineDistanceMeters(
      { lat: 9.9281, lng: -84.0907 },
      { lat: 9.9282, lng: -84.0907 }
    )).toBeGreaterThan(0)
  })
})
