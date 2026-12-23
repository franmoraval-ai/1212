import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearAuthenticatedServiceWorkerCaches, clearOperationalBrowserStorage } from "@/lib/client-signout"

describe("clearOperationalBrowserStorage", () => {
  beforeEach(() => {
    window.localStorage.clear()
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: undefined })
  })

  it("preserves isolated offline queues while removing other operational data", () => {
    window.localStorage.setItem("ho_auth_session_backup_v1", "session")
    window.localStorage.setItem("ho_auth_user_cache_v1", "profile")
    window.localStorage.setItem("ho_offline_mutation_queue_v1", "sensitive queue")
    window.localStorage.setItem("ho_station_shift_v1", "station state")
    window.localStorage.setItem("unrelated_app_setting", "keep")

    clearOperationalBrowserStorage(window.localStorage)

    expect(window.localStorage.getItem("ho_auth_session_backup_v1")).toBe("session")
    expect(window.localStorage.getItem("ho_auth_user_cache_v1")).toBe("profile")
    expect(window.localStorage.getItem("ho_offline_mutation_queue_v1")).toBe("sensitive queue")
    expect(window.localStorage.getItem("ho_station_shift_v1")).toBeNull()
    expect(window.localStorage.getItem("unrelated_app_setting")).toBe("keep")
  })

  it("posts CLEAR_AUTH_CACHE through an active controller", async () => {
    const postMessage = vi.fn()
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { controller: { postMessage }, ready: Promise.resolve({ active: null }) },
    })

    await clearAuthenticatedServiceWorkerCaches()

    expect(postMessage).toHaveBeenCalledWith({ type: "CLEAR_AUTH_CACHE" })
  })

  it("uses the ready registration when this page has no controller yet", async () => {
    const postMessage = vi.fn()
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { controller: null, ready: Promise.resolve({ active: { postMessage } }) },
    })

    await clearAuthenticatedServiceWorkerCaches()

    expect(postMessage).toHaveBeenCalledWith({ type: "CLEAR_AUTH_CACHE" })
  })

  it("does not block when no service worker controller exists", async () => {
    await expect(clearAuthenticatedServiceWorkerCaches()).resolves.toBeUndefined()
  })
})
