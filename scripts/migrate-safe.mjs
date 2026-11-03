#!/usr/bin/env node
// Experimental local-only fixture runner. It deliberately never reads supabase/.
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { DOCKER_CONTAINER, verifyDockerTarget } from "./migrate-safe-target.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const FIXTURE_ROOT = path.join(ROOT, "scripts", "migration-fixtures")
const LOCK_A = 1212
const LOCK_B = 20261103
const NON_TRANSACTIONAL_SQL = /\b(create\s+index\s+concurrently|drop\s+index\s+concurrently|vacuum|reindex\b[^;]*\bconcurrently|alter\s+type\b[\s\S]*\badd\s+value)\b/i
const execFileAsync = promisify(execFile)

function abort(message) { throw new Error(message) }
function validateFixtureDirectory(value) {
  if (!value) abort("fixture directory under scripts/migration-fixtures is required")
  const resolved = path.resolve(ROOT, value)
  const relative = path.relative(FIXTURE_ROOT, resolved)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) abort("fixture directory must be a child of scripts/migration-fixtures")
  return resolved
}
function validateTarget(value) {
  if (!value) abort("DATABASE_URL is required")
  let target
  try { target = new URL(value) } catch { abort("DATABASE_URL is invalid") }
  if (!["postgres:", "postgresql:"].includes(target.protocol) || target.hostname !== "127.0.0.1" || target.port !== "55432") abort("only 127.0.0.1:55432 PostgreSQL is allowed")
  if (target.search || target.hash) abort("DATABASE_URL query parameters and fragments are not allowed")
  const database = target.pathname.slice(1)
  if (!/^test_[a-z0-9_]+$/i.test(database)) abort("database must be a dedicated test_* database")
  return { target, database }
}
async function inspectAuthorizedDocker(inspectDocker) {
  await verifyDockerTarget(async name => {
    if (inspectDocker) return inspectDocker(name)
    const { stdout } = await execFileAsync("docker", ["inspect", name])
    const parsed = JSON.parse(stdout)
    return JSON.stringify(parsed[0])
  })
}
async function migrationFiles(directory) {
  return (await fs.readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith(".sql"))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b, "en"))
}
const sha256 = value => createHash("sha256").update(value).digest("hex")

export async function runMigration({
  argv = process.argv.slice(2),
  env = process.env,
  createClient = options => new pg.Client(options),
  inspectDocker,
  log = console.log,
} = {}) {
  const [command = "plan", fixtureArg] = argv
  if (!["plan", "status", "apply"].includes(command)) abort("use plan, status, or apply")
  const fixtureDir = validateFixtureDirectory(fixtureArg)
  const files = await migrationFiles(fixtureDir)
  if (command === "plan") { for (const file of files) log(file); return }

  const { database } = validateTarget(env.DATABASE_URL)
  if (command === "apply") await inspectAuthorizedDocker(inspectDocker)
  const client = createClient({ connectionString: env.DATABASE_URL })
  let connected = false
  let locked = false
  try {
    await client.connect(); connected = true
    const actual = (await client.query("select current_database() as name")).rows[0]?.name
    if (actual !== database) abort("connected database does not match DATABASE_URL")
    let historyExists = Boolean((await client.query("select to_regclass('public.schema_migrations') as name")).rows[0]?.name)
    if (command === "status" && !historyExists) { for (const file of files) log(`pending ${file}`); return }
    if (command === "apply") {
      await client.query("select pg_advisory_lock($1, $2)", [LOCK_A, LOCK_B]); locked = true
      historyExists = Boolean((await client.query("select to_regclass('public.schema_migrations') as name")).rows[0]?.name)
      if (!historyExists) {
        const objectCount = Number((await client.query("select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','v','m','S')")).rows[0]?.count ?? 0)
        if (objectCount !== 0) abort("non-empty database has no reconciled schema_migrations history")
        await client.query("create table public.schema_migrations(version text primary key, checksum text not null check(length(checksum)=64), applied_at timestamptz not null default now(), applied_by text not null)")
      }
    }
    const applied = new Map((await client.query("select version, checksum from public.schema_migrations")).rows.map(row => [row.version, row.checksum]))
    for (const file of files) {
      const sql = await fs.readFile(path.join(fixtureDir, file), "utf8")
      const sum = sha256(sql)
      const previous = applied.get(file)
      if (previous && previous !== sum) abort(`checksum mismatch: ${file}`)
      if (command === "status") { log(`${previous ? "applied" : "pending"} ${file}`); continue }
      if (previous) continue
      if (NON_TRANSACTIONAL_SQL.test(sql)) abort(`non-transactional SQL rejected: ${file}`)
      await client.query("begin")
      try {
        await client.query(sql)
        await client.query("insert into public.schema_migrations(version,checksum,applied_by) values($1,$2,$3)", [file, sum, env.USERNAME || "local-runner"])
        await client.query("commit")
        applied.set(file, sum)
        log(`applied ${file}`)
      } catch (error) { await client.query("rollback"); throw error }
    }
  } finally {
    if (connected && locked) await client.query("select pg_advisory_unlock($1, $2)", [LOCK_A, LOCK_B]).catch(() => undefined)
    if (connected) await client.end().catch(() => undefined)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigration().catch(error => { console.error(`migrate-safe: ${error instanceof Error ? error.message : "unknown error"}`); process.exitCode = 1 })
}
