import { randomBytes } from "node:crypto"
import { execFile, spawn } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { runMigration } from "../migrate-safe.mjs"

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const CONTAINER = "1212-idempotency-pg"
const ROLE = `migration_runner_${randomBytes(6).toString("hex")}`
const PASSWORD = randomBytes(32).toString("hex")
const databases = new Set()
const fixtureDirectories = new Set()

function sqlIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`
}

async function adminSql(sql, database = "postgres") {
  await new Promise((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1"], {
      stdio: ["pipe", "ignore", "pipe"],
    })
    let stderr = ""
    child.stderr.on("data", chunk => { stderr += chunk })
    child.on("error", reject)
    child.on("close", code => code === 0 ? resolve() : reject(new Error(`local PostgreSQL administration failed (${code}): ${stderr.trim()}`)))
    child.stdin.end(sql)
  })
}

async function createDatabase(label) {
  const database = `test_migrate_safe_${label}_${randomBytes(5).toString("hex")}`
  await adminSql(`create database ${sqlIdentifier(database)} owner ${sqlIdentifier(ROLE)};`)
  databases.add(database)
  return {
    database,
    url: `postgresql://${ROLE}:${PASSWORD}@127.0.0.1:55432/${database}`,
  }
}

async function query(url, text) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return await client.query(text)
  } finally {
    await client.end()
  }
}

async function runCli(url, fixture) {
  return execFileAsync(process.execPath, ["scripts/migrate-safe.mjs", "apply", fixture], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: url },
  })
}

const describeLocalPostgres = process.env.RUN_LOCAL_POSTGRES_INTEGRATION === "1"
  ? describe.sequential
  : describe.skip

describeLocalPostgres("migrate-safe integration", () => {
  beforeAll(async () => {
    await adminSql(`create role ${sqlIdentifier(ROLE)} login password '${PASSWORD}' nosuperuser nocreatedb nocreaterole noinherit; grant ${sqlIdentifier(ROLE)} to postgres;`)
  }, 120_000)

  afterAll(async () => {
    for (const database of databases) {
      await adminSql(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${database}' and pid <> pg_backend_pid(); drop database if exists ${sqlIdentifier(database)};`)
    }
    await adminSql(`revoke ${sqlIdentifier(ROLE)} from postgres; drop role if exists ${sqlIdentifier(ROLE)};`)
    for (const directory of fixtureDirectories) await fs.rm(directory, { recursive: true, force: true })
  }, 120_000)

  it("rejects a changed checksum without altering data or history", async () => {
    const { url } = await createDatabase("checksum")
    const fixtureName = `generated-checksum-${randomBytes(5).toString("hex")}`
    const fixtureDirectory = path.join(ROOT, "scripts", "migration-fixtures", fixtureName)
    const fixturePath = path.join(fixtureDirectory, "001_checksum_probe.sql")
    fixtureDirectories.add(fixtureDirectory)
    await fs.mkdir(fixtureDirectory)
    await fs.copyFile(path.join(ROOT, "scripts", "migration-fixtures", "checksum", "001_checksum_probe.sql"), fixturePath)

    await runCli(url, `scripts/migration-fixtures/${fixtureName}`)
    const before = await query(url, "select version, checksum from schema_migrations; select count(*)::int as count from migration_checksum_probe;")
    await fs.appendFile(fixturePath, "\n-- altered without changing version\n")

    await expect(runCli(url, `scripts/migration-fixtures/${fixtureName}`)).rejects.toMatchObject({
      stderr: expect.stringContaining("checksum mismatch: 001_checksum_probe.sql"),
    })
    const after = await query(url, "select version, checksum from schema_migrations; select count(*)::int as count from migration_checksum_probe;")
    expect(after).toEqual(before)
  }, 90_000)

  it("rolls back partial SQL and does not record a failed migration", async () => {
    const { url } = await createDatabase("rollback")

    await expect(runCli(url, "scripts/migration-fixtures/failing")).rejects.toMatchObject({
      stderr: expect.stringContaining("missing_function_for_rollback"),
    })
    const result = await query(url, "select to_regclass('public.migration_runner_should_rollback') as partial; select count(*)::int as count from schema_migrations;")
    expect(result[0].rows[0].partial).toBeNull()
    expect(result[1].rows[0].count).toBe(0)
  }, 90_000)

  it("serializes two independent processes and records each migration once", async () => {
    const { url } = await createDatabase("concurrent")
    const executions = await Promise.all([
      runCli(url, "scripts/migration-fixtures/valid"),
      runCli(url, "scripts/migration-fixtures/valid"),
    ])

    expect(executions.every(result => result.stderr === "")).toBe(true)
    const result = await query(url, "select version, count(*)::int as count from schema_migrations group by version order by version;")
    expect(result.rows).toEqual([
      { version: "001_create_probe.sql", count: 1 },
      { version: "002_add_label.sql", count: 1 },
    ])
  }, 90_000)
})

it("rejects a remote target before constructing pg.Client", async () => {
  let clientConstructions = 0
  await expect(runMigration({
    argv: ["status", "scripts/migration-fixtures/valid"],
    env: { DATABASE_URL: "postgresql://user:secret@remote.invalid:5432/test_remote" },
    createClient: () => {
      clientConstructions += 1
      throw new Error("must not construct client")
    },
  })).rejects.toThrow("only 127.0.0.1:55432 PostgreSQL is allowed")
  expect(clientConstructions).toBe(0)
})

it("rejects connection-string overrides before constructing pg.Client", async () => {
  for (const databaseUrl of [
    "postgresql://127.0.0.1:55432/test_remote?host=remote.invalid&port=5432",
    "postgresql://127.0.0.1:55432/test_remote#remote.invalid",
  ]) {
    let clientConstructions = 0
    await expect(runMigration({
      argv: ["status", "scripts/migration-fixtures/valid"],
      env: { DATABASE_URL: databaseUrl },
      createClient: () => {
        clientConstructions += 1
        throw new Error("must not construct client")
      },
    })).rejects.toThrow("DATABASE_URL query parameters and fragments are not allowed")
    expect(clientConstructions).toBe(0)
  }
})
