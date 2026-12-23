import { describe, expect, it } from "vitest"
import { createStationDeviceToken, hashStationDeviceToken, readStationDeviceToken, STATION_DEVICE_COOKIE } from "@/lib/station-devices"

describe("station device identity", () => {
  it("creates high-entropy opaque tokens and stores only a stable hash", () => {
    const token = createStationDeviceToken()
    expect(token.length).toBeGreaterThanOrEqual(40)
    expect(hashStationDeviceToken(token)).toMatch(/^[a-f0-9]{64}$/)
    expect(hashStationDeviceToken(token)).toBe(hashStationDeviceToken(token))
  })

  it("reads the station token from an HttpOnly-style cookie header", () => {
    const request = new Request("http://localhost/api/shifts", {
      headers: { cookie: `other=1; ${STATION_DEVICE_COOKIE}=device-token-1; theme=dark` },
    })
    expect(readStationDeviceToken(request)).toBe("device-token-1")
  })
})
