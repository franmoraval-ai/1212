import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { hashShiftPin, verifyShiftPin } from "@/lib/shift-credentials"

describe("shift credentials", () => {
  it("stores new PINs with a salted scrypt hash", () => {
    const first = hashShiftPin("4826")
    const second = hashShiftPin("4826")

    expect(first).toMatch(/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/)
    expect(second).not.toBe(first)
    expect(verifyShiftPin("4826", first)).toBe(true)
    expect(verifyShiftPin("4827", first)).toBe(false)
  })

  it("keeps existing SHA-256 PIN credentials compatible during rollout", () => {
    const legacy = createHash("sha256").update("ho-station-shift:1234").digest("hex")
    expect(verifyShiftPin("1234", legacy)).toBe(true)
    expect(verifyShiftPin("9999", legacy)).toBe(false)
  })
})
