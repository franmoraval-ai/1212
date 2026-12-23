// @vitest-environment node
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import postcss from "postcss"
import tailwindcss from "tailwindcss"
import { expect, it } from "vitest"
import { PageHeader } from "@/components/layout/page-header"

const chrome = "/usr/bin/google-chrome"

it.skipIf(!existsSync(chrome))("keeps supervision text readable on phones and beside the sidebar", async () => {
  // Simulate the intrinsic widths of the three actions and the tab group.
  const markup = renderToStaticMarkup(
    <PageHeader wrapActions title="Control de supervisión"
      description="Registre revisiones, evidencias y hallazgos. Consulte el historial del equipo en un solo lugar."
      actions={<>{[140, 90, 80, 260].map(width => (
        <button key={width} style={{ width, height: 40 }} />
      ))}</>}
    />
  )
  const { css } = await postcss([tailwindcss({
    content: [{ raw: markup, extension: "html" }],
  })]).process("@tailwind base; @tailwind utilities;", { from: undefined })
  const dir = mkdtempSync(join(tmpdir(), "header-layout-"))
  try {
    const path = join(dir, "index.html")
    writeFileSync(path, `<!doctype html><body><script>
      for (const [viewport, available] of [[360,312], [980,660], [1440,1120]]) {
        const frame = document.createElement("iframe")
        frame.width = viewport
        frame.height = 600
        document.body.append(frame)
        const doc = frame.contentDocument
        doc.body.innerHTML = ${JSON.stringify("<style>" + css + "</style>" + markup)}
        const header = doc.querySelector("body > div")
        header.style.width = available + "px"
        const [copy, controls] = header.children
        const stacked = controls.offsetTop >= copy.offsetTop + copy.offsetHeight
        if (header.scrollWidth > available || copy.offsetWidth < Math.min(384, available)
          || stacked !== (viewport < 1440)) throw Error("Layout failed at " + viewport)
      }
      document.body.dataset.layout = "passed"
    </script></body>`)
    const html = execFileSync(chrome, ["--headless", "--disable-gpu", "--no-first-run",
      "--user-data-dir=" + dir, "--dump-dom", "file://" + path],
    { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] })
    expect(html).toContain('data-layout="passed"')
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}, 30000)
