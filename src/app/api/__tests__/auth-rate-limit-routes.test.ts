import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const { rpc, getUser, updateUserById } = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn(), updateUserById: vi.fn() }))
vi.mock("@/lib/server-auth", () => ({ getAdminClient: () => ({ admin: { rpc, auth: { getUser, admin: { updateUserById } } } }) }))
vi.mock("@/lib/supabase-server", () => ({ createClient: async () => ({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) } }) }))
import { POST as loginPost } from "@/app/api/auth/login/route"
import { POST as recoverPost } from "@/app/api/auth/recover/route"
import { POST as signupPost } from "@/app/api/auth/signup/route"
import { POST as updatePasswordPost } from "@/app/api/auth/update-password/route"

declare global {
  var __hoAuthRateLimitStore: Map<string, { count: number; resetAt: number }> | undefined
}

type RouteHandler = (request: Request) => Promise<Response>

function findSecurityEvent(calls: unknown[][], eventName: string) {
  for (const call of calls) {
    const serialized = String(call[0] ?? "")
    try {
      const parsed = JSON.parse(serialized) as {
        event?: string
        severity?: string
        path?: string
        tags?: string[]
        metadata?: Record<string, unknown>
      }
      if (parsed.event === eventName) return parsed
    } catch {
      // Ignore non-JSON logs.
    }
  }
  return null
}

function createJsonRequest(url: string, body: Record<string, unknown>) {
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": "203.0.113.77",
    },
    body: JSON.stringify(body),
  })
}

async function exhaustWindow(routeHandler: RouteHandler, attempts: number, requestFactory: () => Request) {
  for (let index = 0; index < attempts; index += 1) {
    await routeHandler(requestFactory())
  }

  return routeHandler(requestFactory())
}

describe("auth routes rate-limit contract", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-05-05T00:00:00.000Z"))
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "")
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "")
    vi.stubEnv("PUBLIC_SIGNUP_ENABLED", "true")
    vi.stubEnv("AUTH_RATE_LIMIT_HMAC_SECRET", "test-only-hmac-secret-with-at-least-32-chars")
    const counts = new Map<string, number>()
    rpc.mockImplementation(async (_name: string, args: { p_bucket_key: string; p_limit: number }) => {
      const count = (counts.get(args.p_bucket_key) ?? 0) + 1
      counts.set(args.p_bucket_key, count)
      return { data: [{ allowed: count <= args.p_limit, retry_after_seconds: 60 }], error: null }
    })
    getUser.mockResolvedValue({ data: { user: { id: "rate-user-a" } }, error: null })
    updateUserById.mockResolvedValue({ error: null })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it("returns 429 with Retry-After for login route when limit is exhausted", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)

    const response = await exhaustWindow(loginPost, 10, () =>
      createJsonRequest("http://localhost/api/auth/login", {
        email: "rate-login@hoseguridad.com",
        password: "x",
      }),
    )

    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toMatchObject({ error: "Demasiados intentos. Espere un momento e intente de nuevo." })
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1)

    const event = findSecurityEvent(warnSpy.mock.calls, "auth.login.rate_limited")
    expect(event).toMatchObject({
      event: "auth.login.rate_limited",
      severity: "warn",
      path: "/api/auth/login",
      tags: ["auth", "login", "rate-limit"],
      metadata: { emailDomain: "hoseguridad.com" },
    })
  })

  it("returns 429 with Retry-After for recover route when limit is exhausted", async () => {
    const response = await exhaustWindow(recoverPost, 6, () =>
      createJsonRequest("http://localhost/api/auth/recover", {
        email: "rate-recover@hoseguridad.com",
        redirectTo: "/login",
      }),
    )

    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toMatchObject({ error: "Demasiadas solicitudes de recuperación. Espere e intente nuevamente." })
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1)
  })

  it("returns 429 with Retry-After for signup route when limit is exhausted", async () => {
    const response = await exhaustWindow(signupPost, 6, () =>
      createJsonRequest("http://localhost/api/auth/signup", {
        fullName: "Rate Limited",
        email: "rate-signup@hoseguridad.com",
        password: "123",
      }),
    )

    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toMatchObject({ error: "Demasiados intentos de registro. Espere e intente nuevamente." })
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1)
  })

  it("rejects public signup when registration is disabled", async () => {
    vi.stubEnv("PUBLIC_SIGNUP_ENABLED", "false")

    const response = await signupPost(createJsonRequest("http://localhost/api/auth/signup", {
      fullName: "Public User",
      email: "public@hoseguridad.com",
      password: "Temporal123!A",
    }))

    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ error: "El registro público está deshabilitado. Solicite acceso a un administrador." })
  })

  it("returns 429 with Retry-After for update-password route when limit is exhausted", async () => {
    const response = await exhaustWindow(updatePasswordPost, 8, () =>
      new Request("http://localhost/api/auth/update-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" },
        body: JSON.stringify({ password: "Temporal123!A" }),
      }),
    )

    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toMatchObject({ error: "Demasiadas solicitudes. Espere e intente nuevamente." })
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1)
  })

  it("returns 503 without updating a password when the identity RPC fails", async () => {
    let calls = 0
    rpc.mockImplementation(async () => ({ data: calls++ === 0 ? [{ allowed: true, retry_after_seconds: 60 }] : null, error: calls > 1 ? { message: "db unavailable" } : null }))
    const response = await updatePasswordPost(new Request("http://localhost/api/auth/update-password", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer token-a" }, body: JSON.stringify({ password: "Temporal123!A" }) }))
    expect(response.status).toBe(503)
    expect(await response.text()).not.toMatch(/token-a|@|secret/i)
    expect(updateUserById).not.toHaveBeenCalled()
  })

  it("does not update a password when bearer authentication fails", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "invalid" } })
    const response = await updatePasswordPost(new Request("http://localhost/api/auth/update-password", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer invalid" }, body: JSON.stringify({ password: "Temporal123!A", userId: "forged" }) }))
    expect(response.status).toBe(401)
    expect(await response.text()).not.toMatch(/forged|invalid/i)
    expect(updateUserById).not.toHaveBeenCalled()
  })

  it("isolates authenticated A and B behind the same IP", async () => {
    const keys: string[] = []
    rpc.mockImplementation(async (_: string, args: { p_bucket_key: string }) => {
      keys.push(args.p_bucket_key)
      return { data: [{ allowed: keys.length !== 2, retry_after_seconds: 30 }], error: null }
    })
    getUser.mockResolvedValueOnce({ data: { user: { id: "user-a" } }, error: null }).mockResolvedValueOnce({ data: { user: { id: "user-b" } }, error: null })
    const makeRequest = (token: string) => new Request("http://localhost/api/auth/update-password", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "x-forwarded-for": "203.0.113.77" }, body: JSON.stringify({ password: "Temporal123!A", userId: "forged" }) })
    expect((await updatePasswordPost(makeRequest("a"))).status).toBe(429)
    expect((await updatePasswordPost(makeRequest("b"))).status).toBe(200)
    expect(keys[0]).toBe(keys[2])
    expect(keys[1]).not.toBe(keys[3])
    expect(updateUserById).toHaveBeenCalledWith("user-b", expect.anything())
  })

  it("consumes the global bucket exactly once per authenticated request", async () => {
    const keys: string[] = []
    rpc.mockImplementation(async (_: string, args: { p_bucket_key: string }) => { keys.push(args.p_bucket_key); return { data: [{ allowed: true, retry_after_seconds: 60 }], error: null } })
    await updatePasswordPost(new Request("http://localhost/api/auth/update-password", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer t" }, body: JSON.stringify({ password: "Temporal123!A" }) }))
    expect(keys).toHaveLength(2)
    expect(keys[0]).not.toBe(keys[1])
  })
})
