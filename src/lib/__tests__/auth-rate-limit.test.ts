import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const rpc = vi.fn()
vi.mock("@/lib/server-auth", () => ({ getAdminClient: () => ({ admin: { rpc } }) }))

import { buildAuthRateLimitKey, consumeAuthRateLimit, getTrustedVercelIp } from "@/lib/auth-rate-limit"

const request = () => new Request("https://hoseguridad.com/api/auth/login", { headers: { "x-forwarded-for": "203.0.113.10" } })

describe("auth rate limit RPC", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_RATE_LIMIT_HMAC_SECRET", "test-only-hmac-secret-with-at-least-32-chars")
    rpc.mockResolvedValue({ data: [{ allowed: true, retry_after_seconds: 60 }], error: null })
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

  it("allows an RPC-approved identity without persisting its plaintext", async () => {
    const result = await consumeAuthRateLimit({ request: request(), scope: "auth-login", identity: "Officer@Example.test", limit: 2, windowMs: 60_000 })
    expect(result).toMatchObject({ ok: true, retryAfterSec: 60 })
    expect(rpc).toHaveBeenCalledWith("consume_auth_rate_limit", expect.objectContaining({ p_bucket_key: expect.stringMatching(/^[a-f0-9]{64}$/) }))
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("Officer@Example.test")
  })

  it("returns the RPC block and Retry-After", async () => {
    rpc.mockResolvedValue({ data: [{ allowed: false, retry_after_seconds: 17 }], error: null })
    await expect(consumeAuthRateLimit({ request: request(), scope: "auth-login", identity: "a", limit: 2, windowMs: 60_000 })).resolves.toMatchObject({ ok: false, retryAfterSec: 17 })
  })

  it("fails closed when the RPC fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } })
    await expect(consumeAuthRateLimit({ request: request(), scope: "auth-login", identity: "a", limit: 2, windowMs: 60_000 })).resolves.toMatchObject({ ok: false, unavailable: true })
  })

  it("derives distinct opaque buckets for distinct identities", async () => {
    await consumeAuthRateLimit({ request: request(), scope: "auth-login", identity: "a", limit: 2, windowMs: 60_000 })
    const first = rpc.mock.calls[0][1].p_bucket_key
    rpc.mockClear()
    await consumeAuthRateLimit({ request: request(), scope: "auth-login", identity: "b", limit: 2, windowMs: 60_000 })
    expect(rpc.mock.calls[0][1].p_bucket_key).not.toBe(first)
  })

  it("keeps IP limiting disabled by default", () => {
    expect(getTrustedVercelIp(request())).toBeNull()
    expect(buildAuthRateLimitKey(request(), "auth-login", "a")).toContain("no-trusted-ip")
  })
})
