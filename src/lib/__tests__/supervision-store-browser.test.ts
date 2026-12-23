// @vitest-environment node
import { it, expect } from "vitest"
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ts from "typescript"

const chrome = "/usr/bin/google-chrome"

it.skipIf(!existsSync(chrome))("persists evidence through reload, aborts collisions and isolates accounts in Chrome", async () => {
  const modules = new Map<string,string>()
  for (const name of ["offline-owner", "supervision-store", "internal-api"]) {
    const code = readFileSync(join(process.cwd(), "src/lib", name + ".ts"), "utf8")
    modules.set("/" + name, ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText)
  }
  let done!: (message: string) => void
  const result = new Promise<string>(resolve => { done = resolve })
  const server = createServer((req, res) => {
    const url = req.url ?? ""
    if (url.startsWith("/result?")) {
      done(decodeURIComponent(url.slice(8)))
      res.end()
    } else if (modules.has(url)) {
      res.setHeader("Content-Type", "text/javascript")
      res.end(modules.get(url))
    } else {
      res.setHeader("Content-Type", "text/html")
      res.end(`<!doctype html><script type="module">
        import * as store from "/supervision-store"
        import {setOfflineOwner} from "/offline-owner"
        import {fetchInternalApi} from "/internal-api"
        const check = (value, message) => { if (!value) throw Error(message) }
        try {
          let a = setOfflineOwner("A")
          if (!location.search) {
            await store.writeEntry(a, {owner:"A",id:"draft",saved:1,data:{photos:["x".repeat(2600000)]}})
            location.replace("/?resume")
          } else {
            const draft = await store.readDraft(a)
            check(draft.data.photos[0].length === 2600000, "evidence")
            await store.writeEntry(a, {...draft,id:"report"},true)
            check(!await store.readDraft(a), "draft removal")
            await store.writeEntry(a,draft)
            try { await store.writeEntry(a, {...draft,id:"report"},true) } catch {}
            check(await store.readDraft(a), "transaction rollback")
            const b = setOfflineOwner("B")
            check(!(await store.pendingEntries(b)).length, "ownership")
            let blocked = false
            try {
              await fetchInternalApi({auth:{getSession:async()=>({data:{session:{user:{id:"B"},access_token:"test"}}})}}, "/unexpected", {supervisionOwner:a})
            } catch { blocked = true }
            check(blocked, "session change")
            a = setOfflineOwner("A")
            check((await store.pendingEntries(a)).length === 1, "recovery")
            await store.removeEntry(a,"report")
            check(!(await store.pendingEntries(a)).length, "removal")
            await fetch("/result?ok")
          }
        } catch (error) { await fetch("/result?" + encodeURIComponent(String(error))) }
      </script>`)
    }
  })
  const dir = mkdtempSync(join(tmpdir(), "supervision-test-"))
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw Error("Missing HTTP port")
  const browser = spawn(chrome, ["--headless", "--disable-gpu", "--no-first-run", "--user-data-dir=" + dir,
    "http://127.0.0.1:" + address.port], {stdio:"ignore"})
  browser.on("exit", code => done("Chrome exited " + code))
  const timer = setTimeout(() => done("Chrome timed out"), 20000)
  try { expect(await result).toBe("ok") }
  finally {
    clearTimeout(timer)
    browser.kill()
    server.closeAllConnections()
    server.close()
    if (browser.exitCode === null && !browser.signalCode) await new Promise(resolve => browser.once("exit", resolve))
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}, 30000)
