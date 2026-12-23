import { readFileSync } from "node:fs"
import path from "node:path"
import vm from "node:vm"
import { describe, expect, it, vi } from "vitest"

function loadWorker(options?: { cacheKeys?: string[]; cachedResponse?: Response | undefined; fetchImpl?: typeof fetch }) {
  const listeners = new Map<string, (event: any) => void>()
  const cache = {
    addAll: vi.fn(async () => undefined),
    match: vi.fn(async () => options?.cachedResponse),
    put: vi.fn(async () => undefined),
  }
  const caches = {
    keys: vi.fn(async () => options?.cacheKeys ?? []),
    delete: vi.fn(async () => true),
    open: vi.fn(async () => cache),
  }
  const self = {
    addEventListener: (type: string, listener: (event: any) => void) => listeners.set(type, listener),
    skipWaiting: vi.fn(),
    location: { origin: "https://app.test" },
    clients: { claim: vi.fn(), matchAll: vi.fn(async () => []), openWindow: vi.fn() },
    registration: { showNotification: vi.fn() },
  }
  const source = readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8")
  vm.runInNewContext(source, { self, caches, fetch: options?.fetchImpl ?? globalThis.fetch, URL, Response, Promise })
  return { listeners, cache, caches }
}

function waitableEvent() {
  const waits: Promise<unknown>[] = []
  return { event: { waitUntil: (promise: Promise<unknown>) => waits.push(promise) }, waits }
}

describe("service worker cache isolation", () => {
  it("purges legacy authenticated caches on activation", async () => {
    const worker = loadWorker({ cacheKeys: ["ho-seguridad-v10-standalone", "ho-seguridad-static-v13", "other-cache"] })
    const { event, waits } = waitableEvent()

    worker.listeners.get("activate")?.(event)
    await Promise.all(waits)

    expect(worker.caches.delete).toHaveBeenCalledWith("ho-seguridad-v10-standalone")
    expect(worker.caches.delete).not.toHaveBeenCalledWith("ho-seguridad-static-v13")
    expect(worker.caches.delete).not.toHaveBeenCalledWith("other-cache")
  })

  it("purges authenticated caches when CLEAR_AUTH_CACHE is received", async () => {
    const worker = loadWorker({ cacheKeys: ["ho-seguridad-v10-standalone", "ho-seguridad-static-v13"] })
    const { event, waits } = waitableEvent()

    worker.listeners.get("message")?.({ ...event, data: { type: "CLEAR_AUTH_CACHE" } })
    await Promise.all(waits)

    expect(worker.caches.delete).toHaveBeenCalledWith("ho-seguridad-v10-standalone")
  })

  it("never caches failed authenticated navigation and returns a generic offline response", async () => {
    const worker = loadWorker({ fetchImpl: vi.fn(async () => { throw new Error("offline") }) as unknown as typeof fetch })
    let responsePromise: Promise<Response> | undefined

    worker.listeners.get("fetch")?.({
      request: { method: "GET", url: "https://app.test/rounds", mode: "navigate", destination: "document" },
      respondWith: (promise: Promise<Response>) => { responsePromise = promise },
    })

    if (!responsePromise) throw new Error("Expected the worker to respond to navigation")
    const response = await responsePromise
    expect(response.status).toBe(503)
    expect(await response.text()).toContain("Sin conexión")
    expect(worker.cache.put).not.toHaveBeenCalled()
  })

  it.each(["/", "/supervision"])("uses only the public field shell for offline launch at %s", async path => {
    const shell = new Response("field")
    const worker = loadWorker({ cachedResponse: shell, fetchImpl: vi.fn().mockRejectedValue(new Error("offline")) })
    let result: Promise<Response> | undefined
    worker.listeners.get("fetch")?.({
      request: { method: "GET", url: "https://app.test" + path, mode: "navigate" },
      respondWith: (promise: Promise<Response>) => { result = promise },
    })
    expect(await result).toBe(shell)
    expect(worker.cache.match).toHaveBeenCalledWith("/field-v1.html")
    expect(worker.cache.put).not.toHaveBeenCalled()
  })

  it("serves a cached public static asset while offline", async () => {
    const cached = new Response("asset", { status: 200 })
    const fetchImpl = vi.fn()
    const worker = loadWorker({ cachedResponse: cached, fetchImpl: fetchImpl as unknown as typeof fetch })
    let responsePromise: Promise<Response> | undefined

    worker.listeners.get("fetch")?.({
      request: { method: "GET", url: "https://app.test/icons/icon-192.png", mode: "no-cors", destination: "image" },
      respondWith: (promise: Promise<Response>) => { responsePromise = promise },
    })

    expect(await responsePromise).toBe(cached)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
