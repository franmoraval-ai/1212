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

it.skipIf(!existsSync(chrome))("opens a protected offline supervision after failed navigation and queues it in Chrome", async () => {
  const modules = new Map<string,string>()
  for (const name of ["offline-owner", "supervision-store", "internal-api"]) {
    const code = readFileSync(join(process.cwd(), "src/lib", name + ".ts"), "utf8")
    modules.set("/" + name, ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText)
  }
  let done!: (message: string) => void
  let disconnected = false
  const server = createServer((req, res) => {
    const url = req.url ?? ""
    if (url === "/supervision" || (disconnected && ["/field-v1.js", "/field-v1.html", "/field-key-v1.js"].includes(url))) {
      req.socket.destroy()
    } else if (["/sw.js", "/field-v1.html", "/field-v1.js", "/field-key-v1.js"].includes(url)) {
      res.setHeader("Content-Type", url.endsWith(".js") ? "text/javascript" : "text/html")
      res.end(readFileSync(join(process.cwd(), "public", url.slice(1))))
    } else if (url.startsWith("/result?")) {
      done(decodeURIComponent(url.slice(8)))
      res.end()
    } else if (modules.has(url)) {
      res.setHeader("Content-Type", "text/javascript")
      res.end(modules.get(url))
    } else {
      res.setHeader("Content-Type", "text/html")
      res.end(`<!doctype html><script type="module">
        import {prepare,unlock} from "/field-key-v1.js"
        import {setOfflineOwner} from "/offline-owner"
        import {pendingEntries} from "/supervision-store"
        const check = (ok,msg) => { if (!ok) throw Error(msg) }
        const wait = async fn => {
          for(let i=0;i<120;i++) { if(fn()) return; await new Promise(r=>setTimeout(r,60)) }
          throw Error("Timeout: "+fn.toString())
        }
        try {
          const owner = !location.search ? setOfflineOwner("A") : JSON.parse(localStorage.getItem("ho_offline_owner_context_v1"))
          const secret = "Test9!xy"
          if (!location.search) {
          await prepare(owner,secret,{operationCatalog:[{id:"one",operationName:"Op",clientName:"Post"}],officerDirectory:[]})
          check(!localStorage.getItem("ho_field_v1").includes(secret),"plaintext password")
          check(!await unlock("wrong").catch(()=>null),"wrong secret")
          await navigator.serviceWorker.register("/sw.js")
          await navigator.serviceWorker.ready
          await wait(()=>navigator.serviceWorker.controller)
          await fetch("/result?prepared")
          } else {
          check(navigator.serviceWorker.controller, "worker missing after restart")
          const frame = document.createElement("iframe")
          frame.src="/supervision"
          document.body.append(frame)
          const field = id=> frame.contentDocument?.getElementById(id)
          await wait(()=>field("gate")?.onsubmit)
          field("secret").value=secret
          field("gate").requestSubmit()
          await wait(()=>field("review")?.hidden === false)
          field("post").value="0"
          field("kind").value="Propiedad"
          field("kind").onchange()
          Object.defineProperty(frame.contentWindow.navigator,"geolocation",{value:{getCurrentPosition:cb=>cb({coords:{latitude:1,longitude:2,accuracy:5},timestamp:Date.now()})}})
          field("gps").click()
          field("review").requestSubmit()
          await wait(()=>field("message").textContent.includes("Guardada"))
          const rows=await pendingEntries(owner)
          check(rows.length===1 && rows[0].data.gps.lat===1 && rows[0].data.review_post==="Post","queue")
          const b=setOfflineOwner("B")
          check(!await unlock(secret).catch(()=>null),"cross-account")
          check(!(await pendingEntries(b)).length,"queue isolation")
          await wait(()=>field("review")?.hidden)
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
  const port = address.port
  async function launch(suffix: string) {
  const result = new Promise<string>(resolve => { done = resolve })
  const browser = spawn(chrome, ["--headless", "--disable-gpu", "--no-first-run", "--user-data-dir=" + dir,
    "http://127.0.0.1:" + port + suffix], {stdio:"ignore"})
  browser.on("exit", code => done("Chrome exited " + code))
  const timer = setTimeout(() => done("Chrome timed out"), 20000)
  try { return await result }
  finally {
    clearTimeout(timer)
    browser.kill()
    if (browser.exitCode === null && !browser.signalCode) await new Promise(resolve => browser.once("exit", resolve))
  }
  }
  try {
    expect(await launch("/")).toBe("prepared")
    disconnected = true
    expect(await launch("/?restart")).toBe("ok")
  } finally {
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}, 50000)
