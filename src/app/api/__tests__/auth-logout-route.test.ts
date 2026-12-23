import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { cookieSet, cookiesMock } = vi.hoisted(() => ({
  cookieSet: vi.fn(),
  cookiesMock: vi.fn(async () => ({
    getAll: () => [{ name: "sb-project-auth-token", value: "cookie" }],
  })),
}))

vi.mock("next/headers", () => ({ cookies: cookiesMock }))

describe("/api/auth/logout", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo.supabase.co")
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key")
  })

  afterEach(() => vi.unstubAllGlobals())

  it("revokes the global Supabase session before clearing cookies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetchMock)
    const { POST } = await import("@/app/api/auth/logout/route")

    const response = await POST(new Request("http://localhost/api/auth/logout", {
      method: "POST",
      headers: { Authorization: "Bearer token-a" },
    }))

    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith(
      "https://demo.supabase.co/auth/v1/logout?scope=global",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer token-a" }),
      })
    )
    expect(cookieSet).not.toHaveBeenCalled()
  })

  it("keeps cookies intact when remote revocation fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("failed", { status: 500 })))
    const { POST } = await import("@/app/api/auth/logout/route")

    const response = await POST(new Request("http://localhost/api/auth/logout", {
      method: "POST",
      headers: { Authorization: "Bearer token-a" },
    }))

    expect(response.status).toBe(502)
    expect(cookieSet).not.toHaveBeenCalled()
  })
})
