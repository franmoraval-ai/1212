import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { supabaseMock, validatorAuthMock, createClientMock, authStateCallback } = vi.hoisted(() => ({
  supabaseMock: { auth: {} as Record<string, ReturnType<typeof vi.fn>> },
  validatorAuthMock: {} as Record<string, ReturnType<typeof vi.fn>>,
  createClientMock: vi.fn(),
  authStateCallback: { current: null as ((event: string, session: { user?: { id?: string } } | null) => void) | null },
}))

vi.mock("@/lib/supabase", () => ({ supabase: supabaseMock }))
vi.mock("@/lib/internal-api", () => ({ fetchInternalApi: vi.fn(async () => new Response(JSON.stringify({ user: {} }), { status: 200 })) }))
vi.mock("@supabase/supabase-js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supabase/supabase-js")>()
  return { ...actual, createClient: createClientMock }
})

import { SupabaseProvider } from "@/supabase/provider"

const LEGACY_KEY = "ho_auth_session_backup_v1"
const nativeUser = { id: "native-user", email: "native@example.test" }
const legacyUser = { id: "legacy-user", email: "legacy@example.test" }

function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value })
}

async function mountProvider() {
  const root = createRoot(document.createElement("div"))
  await act(async () => {
    root.render(createElement(SupabaseProvider, null, createElement("div", null, "probe")))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return root
}

async function flushAsyncWork() {
  await act(async () => {
    for (let index = 0; index < 4; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((nextResolve) => { resolve = nextResolve })
  return { promise, resolve }
}

describe("provider legacy session migration", () => {
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    window.localStorage.clear()
    setOnline(true)
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co")
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key")
    authStateCallback.current = null
    supabaseMock.auth = {
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      setSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      refreshSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      onAuthStateChange: vi.fn((callback: (event: string, session: { user?: { id?: string } } | null) => void) => {
        authStateCallback.current = callback
        return { data: { subscription: { unsubscribe: vi.fn() } } }
      }),
    }
    validatorAuthMock.setSession = vi.fn(async () => ({ data: { session: null }, error: null }))
    validatorAuthMock.getUser = vi.fn(async () => ({ data: { user: null }, error: null }))
    createClientMock.mockReturnValue({ auth: validatorAuthMock })
  })

  afterEach(async () => {
    if (root) await act(async () => root?.unmount())
    root = null
    vi.unstubAllEnvs()
  })

  it("prefers native storage and retires the legacy backup without new token writes", async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ accessToken: "legacy-access", refreshToken: "legacy-refresh" }))
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: { user: nativeUser } }, error: null })

    root = await mountProvider()

    expect(createClientMock).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
  })

  it("validates and promotes a legacy session while preserving offline queues", async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ accessToken: "legacy-access", refreshToken: "legacy-refresh" }))
    window.localStorage.setItem("ho_offline_mutation_queue_v1", "pending")
    validatorAuthMock.setSession.mockResolvedValue({ data: { session: { access_token: "fresh-access", refresh_token: "fresh-refresh" } }, error: null })
    validatorAuthMock.getUser.mockResolvedValue({ data: { user: legacyUser }, error: null })
    supabaseMock.auth.setSession.mockResolvedValue({ data: { session: { user: legacyUser } }, error: null })

    root = await mountProvider()

    await flushAsyncWork()
    expect(validatorAuthMock.getUser).toHaveBeenCalledWith("fresh-access")
    expect(supabaseMock.auth.setSession).toHaveBeenCalledWith({ access_token: "fresh-access", refresh_token: "fresh-refresh" })
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(window.localStorage.getItem("ho_offline_mutation_queue_v1")).toBe("pending")
  })

  it("keeps legacy credentials offline without promoting them", async () => {
    setOnline(false)
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ accessToken: "legacy-access", refreshToken: "legacy-refresh" }))

    root = await mountProvider()

    expect(createClientMock).not.toHaveBeenCalled()
    expect(supabaseMock.auth.setSession).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LEGACY_KEY)).not.toBeNull()
  })

  it("removes the legacy backup when another identity signs in", async () => {
    setOnline(false)
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ accessToken: "legacy-access", refreshToken: "legacy-refresh" }))
    window.localStorage.setItem("ho_offline_mutation_queue_v1", "pending")

    root = await mountProvider()
    authStateCallback.current?.("SIGNED_IN", { user: { id: "other-user" } })
    await flushAsyncWork()

    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(window.localStorage.getItem("ho_offline_mutation_queue_v1")).toBe("pending")
  })

  it("removes a revoked legacy backup and signs out locally", async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ accessToken: "revoked-access", refreshToken: "revoked-refresh" }))
    validatorAuthMock.setSession.mockResolvedValue({
      data: { session: null },
      error: { code: "refresh_token_not_found", message: "Refresh Token Not Found" },
    })

    root = await mountProvider()

    await flushAsyncWork()
    expect(supabaseMock.auth.signOut).toHaveBeenCalledWith({ scope: "local" })
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(supabaseMock.auth.setSession).not.toHaveBeenCalled()
  })

  it("invalidates a pending legacy restore after SIGNED_OUT", async () => {
    const userResult = deferred<{ data: { user: typeof legacyUser }; error: null }>()
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ accessToken: "legacy-access", refreshToken: "legacy-refresh" }))
    window.localStorage.setItem("ho_offline_mutation_queue_v1", "pending")
    window.localStorage.setItem("ho_rounds_context_cache_v1", "cached rounds")
    window.localStorage.setItem("ho_supervision_context_cache_v3", "cached directory")
    validatorAuthMock.setSession.mockResolvedValue({ data: { session: { access_token: "fresh-access", refresh_token: "fresh-refresh" } }, error: null })
    validatorAuthMock.getUser.mockReturnValue(userResult.promise)

    root = await mountProvider()
    authStateCallback.current?.("SIGNED_OUT", null)
    userResult.resolve({ data: { user: legacyUser }, error: null })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    expect(supabaseMock.auth.setSession).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(window.localStorage.getItem("ho_offline_mutation_queue_v1")).toBe("pending")
    expect(window.localStorage.getItem("ho_rounds_context_cache_v1")).toBeNull()
    expect(window.localStorage.getItem("ho_supervision_context_cache_v3")).toBeNull()
  })
})
