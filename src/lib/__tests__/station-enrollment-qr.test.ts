import { describe, expect, it } from "vitest"
import { parseStationEnrollmentQr } from "@/lib/station-enrollment-qr"

describe("parseStationEnrollmentQr", () => {
  const origin = "https://hoseguridad.com"

  it("accepts a same-origin station enrollment invitation", () => {
    expect(parseStationEnrollmentQr(`${origin}/station-enroll?token=abc-123`, origin))
      .toBe("/station-enroll?token=abc-123")
  })

  it("accepts a relative invitation from the same application", () => {
    expect(parseStationEnrollmentQr("/station-enroll?token=local%20token", origin))
      .toBe("/station-enroll?token=local%20token")
  })

  it("rejects another origin", () => {
    expect(parseStationEnrollmentQr("https://malicious.example/station-enroll?token=abc", origin))
      .toBeNull()
  })

  it("rejects another route, missing token, and invalid values", () => {
    expect(parseStationEnrollmentQr(`${origin}/rounds?token=abc`, origin)).toBeNull()
    expect(parseStationEnrollmentQr(`${origin}/station-enroll`, origin)).toBeNull()
    expect(parseStationEnrollmentQr("not-a-url", origin)).toBeNull()
  })
})
