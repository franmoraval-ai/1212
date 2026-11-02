import { describe, expect, it } from "vitest"
import { isInvalidRefreshTokenError, isTerminalSessionError } from "@/lib/auth-session-errors"

describe("isInvalidRefreshTokenError", () => {
  it("recognizes revoked Supabase refresh tokens", () => {
    expect(isInvalidRefreshTokenError(new Error("Invalid Refresh Token: Refresh Token Not Found"))).toBe(true)
    expect(isInvalidRefreshTokenError({ code: "refresh_token_not_found" })).toBe(true)
  })

  it("does not classify connectivity or missing-session errors as revoked tokens", () => {
    expect(isInvalidRefreshTokenError(new Error("Failed to fetch"))).toBe(false)
    expect(isInvalidRefreshTokenError(new Error("Auth session missing!"))).toBe(false)
  })

  it("recognizes terminal legacy-session validation errors", () => {
    expect(isTerminalSessionError(new Error("JWT expired"))).toBe(true)
    expect(isTerminalSessionError({ code: "invalid_jwt" })).toBe(true)
    expect(isTerminalSessionError(new Error("Failed to fetch"))).toBe(false)
  })
})
