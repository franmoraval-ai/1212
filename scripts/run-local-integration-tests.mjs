import { execFile, spawn } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const migrationContainer = "1212-idempotency-pg"

async function commandExists(command, args) {
  try {
    await execFileAsync(command, args, { windowsHide: true })
    return true
  } catch {
    return false
  }
}

if (!(await commandExists("docker", ["version", "--format", "{{.Server.Version}}"]))) {
  console.error("Docker no está disponible. Inicia Docker Desktop y vuelve a ejecutar npm run test:integration:local.")
  process.exit(2)
}

if (!(await commandExists("docker", ["inspect", migrationContainer]))) {
  console.error(
    `Falta el contenedor PostgreSQL "${migrationContainer}". ` +
    "Prepáralo en 127.0.0.1:55432 o ejecuta únicamente la prueba RLS con RUN_LOCAL_ROUND_AUTH_RLS_INTEGRATION=1."
  )
  process.exit(2)
}

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm"
const child = spawn(npmCommand, [
  "exec",
  "--",
  "vitest",
  "run",
  "scripts/__tests__/migrate-safe.test.mjs",
  "src/app/api/__tests__/round-session-auth-rls.integration.test.ts",
], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    RUN_LOCAL_POSTGRES_INTEGRATION: "1",
    RUN_LOCAL_ROUND_AUTH_RLS_INTEGRATION: "1",
  },
})

child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`Las pruebas de integración terminaron por señal ${signal}.`)
    process.exit(1)
  }
  process.exit(code ?? 1)
})
