import { beforeEach, describe, expect, it } from "vitest"
import { getVerifiedOfflineOwner, setOfflineOwner } from "@/lib/offline-owner"

function setOffline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value: !value,
  })
}

describe("verified offline owner", () => {
  beforeEach(() => {
    window.localStorage.clear()
    setOfflineOwner("auth-user-1")
    setOffline(true)
  })

  it("uses the last verified owner to queue work when an offline refresh has no session", async () => {
    const supabase = {
      auth: {
        getSession: async () => ({
          data: { session: null },
          error: { name: "AuthRetryableFetchError" },
        }),
      },
    } as never

    await expect(getVerifiedOfflineOwner(supabase)).resolves.toMatchObject({
      userId: "auth-user-1",
    })
  })

  it("does not use the cached owner when online session validation fails", async () => {
    setOffline(false)
    const supabase = {
      auth: { getSession: async () => ({ data: { session: null }, error: new Error("refresh failed") }) },
    } as never

    await expect(getVerifiedOfflineOwner(supabase)).resolves.toBeNull()
  })

  it("rejects a session belonging to another user even while offline", async () => {
    const supabase = {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: "auth-user-2" } } },
          error: null,
        }),
      },
    } as never

    await expect(getVerifiedOfflineOwner(supabase)).resolves.toBeNull()
  })
})
