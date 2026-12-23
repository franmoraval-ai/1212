import { createHmac, randomBytes, randomUUID } from "node:crypto"
import { execFile, spawn } from "node:child_process"
import { createServer, request as httpRequest, type Server } from "node:http"
import { promisify } from "node:util"
import { createClient } from "@supabase/supabase-js"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { POST as startRoundSession } from "@/app/api/rounds/sessions/start/route"
import { POST as createRoundEvent } from "@/app/api/rounds/sessions/[sessionId]/event/route"

const enabled = process.env.RUN_LOCAL_ROUND_AUTH_RLS_INTEGRATION === "1"
const execFileAsync = promisify(execFile)
const integrationDescribe = enabled ? describe : describe.skip
const DB_IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.166"
const AUTH_IMAGE = "public.ecr.aws/supabase/gotrue:v2.197.0"
const REST_IMAGE = "public.ecr.aws/supabase/postgrest:v14.5"

const schemaSql = (authenticatorPassword: string) => `
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticator nologin; exception when duplicate_object then null; end $$;
alter role anon nologin;
alter role authenticated nologin;
alter role service_role nologin bypassrls;
alter role authenticator login noinherit password '${authenticatorPassword}';
grant anon, authenticated, service_role to authenticator;
grant usage on schema public, auth to anon, authenticated, service_role, authenticator;

create table public.users (
  id uuid primary key,
  email text not null unique,
  first_name text,
  status text not null,
  role_level integer not null,
  assigned text,
  custom_permissions text[] not null default '{}'
);
create table public.rounds (
  id uuid primary key default gen_random_uuid(),
  name text,
  post text,
  status text,
  checkpoints jsonb
);
create table public.round_sessions (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.rounds(id),
  round_name text,
  post_name text,
  officer_id text not null,
  officer_name text,
  supervisor_id text,
  attendance_log_id uuid,
  station_device_id uuid,
  device_user_id uuid,
  status text,
  started_at timestamptz,
  expected_end_at timestamptz,
  checkpoints_total integer,
  checkpoints_completed integer,
  last_scan_at timestamptz,
  last_location jsonb,
  fraud_score integer,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  idempotency_key text
);
create unique index uq_test_round_sessions_idempotency
  on public.round_sessions(officer_id, idempotency_key)
  where idempotency_key is not null;
create table public.round_checkpoint_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.round_sessions(id),
  round_id uuid not null references public.rounds(id),
  checkpoint_id text not null,
  checkpoint_name text,
  event_type text not null,
  token_hash text,
  lat double precision,
  lng double precision,
  accuracy_meters double precision,
  distance_to_target_meters double precision,
  inside_geofence boolean,
  fraud_flag text,
  captured_at timestamptz not null,
  created_at timestamptz not null default now(),
  idempotency_key text
);
create unique index uq_test_round_events_idempotency
  on public.round_checkpoint_events(session_id, idempotency_key)
  where idempotency_key is not null;

create or replace function auth.jwt()
returns jsonb language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function auth.uid()
returns uuid language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (select auth.jwt() ->> 'sub')
  )::uuid
$$;
create or replace function auth.role()
returns text language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (select auth.jwt() ->> 'role')
  )
$$;

create or replace function public.app_current_email()
returns text language sql stable security definer set search_path = public
as $$ select lower(coalesce((select auth.jwt()) ->> 'email', '')) $$;
create or replace function public.app_current_uid()
returns text language sql stable security definer set search_path = public
as $$ select coalesce((select auth.uid())::text, '') $$;
create or replace function public.app_current_role_level()
returns integer language sql stable security definer set search_path = public
as $$
  select coalesce((
    select u.role_level from public.users u
    where lower(coalesce(u.email, '')) = public.app_current_email()
    limit 1
  ), 1)
$$;
create or replace function public.app_current_permissions()
returns text[] language sql stable security definer set search_path = public
as $$
  select coalesce((
    select u.custom_permissions from public.users u
    where lower(coalesce(u.email, '')) = public.app_current_email()
    limit 1
  ), '{}'::text[])
$$;
create or replace function public.app_current_status()
returns text language sql stable security definer set search_path = public
as $$
  select lower(trim(coalesce((
    select u.status from public.users u
    where lower(coalesce(u.email, '')) = public.app_current_email()
    limit 1
  ), 'active')))
$$;
create or replace function public.app_is_active_user()
returns boolean language sql stable security definer set search_path = public
as $$
  select (select auth.role()) = 'authenticated'
    and public.app_current_status() in ('active', 'activo')
$$;
create or replace function public.app_is_role(min_role integer)
returns boolean language sql stable security definer set search_path = public
as $$ select public.app_current_role_level() >= min_role $$;
create or replace function public.app_has_permission(permission text)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(permission = any(public.app_current_permissions()), false) $$;
create or replace function public.app_matches_current_user(value text)
returns boolean language sql stable security definer set search_path = public
as $$
  select lower(trim(coalesce(value, '')))
    in (public.app_current_uid(), public.app_current_email())
$$;
create or replace function public.app_normalize_scope_text(value text)
returns text language sql immutable set search_path = public
as $$
  select regexp_replace(lower(trim(coalesce(value, ''))), '[^a-z0-9]+', ' ', 'g')
$$;
create or replace function public.app_matches_assigned_scope(value text)
returns boolean language sql stable security definer set search_path = public
as $$
  with current_scope as (
    select
      public.app_normalize_scope_text(u.assigned) as assigned_scope,
      public.app_normalize_scope_text(split_part(coalesce(u.assigned, ''), '|', 1)) as operation_scope,
      public.app_normalize_scope_text(split_part(coalesce(u.assigned, ''), '|', 2)) as post_scope
    from public.users u
    where lower(coalesce(u.email, '')) = public.app_current_email()
    limit 1
  ),
  candidate as (select public.app_normalize_scope_text(value) as candidate_scope)
  select exists (
    select 1 from current_scope, candidate
    where candidate.candidate_scope <> ''
      and (
        candidate.candidate_scope = current_scope.assigned_scope
        or candidate.candidate_scope = current_scope.operation_scope
        or candidate.candidate_scope = current_scope.post_scope
        or (
          current_scope.operation_scope <> ''
          and current_scope.post_scope <> ''
          and position(current_scope.operation_scope in candidate.candidate_scope) > 0
          and position(current_scope.post_scope in candidate.candidate_scope) > 0
        )
      )
  )
$$;
create or replace function public.app_can_access_round_session(target_session_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select public.app_is_active_user() and exists (
    select 1 from public.round_sessions rs
    where rs.id = target_session_id
      and (
        public.app_is_role(4)
        or public.app_has_permission('supervision_grouped_view')
        or public.app_matches_current_user(rs.officer_id)
        or public.app_matches_current_user(rs.supervisor_id)
        or public.app_matches_assigned_scope(rs.post_name)
        or public.app_matches_assigned_scope(rs.round_name)
      )
  )
$$;
create or replace function public.app_can_manage_round_session(target_session_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select public.app_is_active_user() and exists (
    select 1 from public.round_sessions rs
    where rs.id = target_session_id
      and (
        public.app_is_role(4)
        or public.app_matches_current_user(rs.officer_id)
        or public.app_matches_current_user(rs.supervisor_id)
      )
  )
$$;

alter table public.round_sessions enable row level security;
alter table public.round_checkpoint_events enable row level security;
create policy round_sessions_select_scoped on public.round_sessions
  for select to authenticated using (public.app_can_access_round_session(id));
create policy round_sessions_insert_owner on public.round_sessions
  for insert to authenticated
  with check (public.app_is_active_user() and public.app_matches_current_user(officer_id));
create policy round_sessions_update_scoped on public.round_sessions
  for update to authenticated using (public.app_can_manage_round_session(id))
  with check (public.app_can_manage_round_session(id));
create policy round_sessions_delete_director on public.round_sessions
  for delete to authenticated using (public.app_is_active_user() and public.app_is_role(4));
create policy round_checkpoint_events_select_scoped on public.round_checkpoint_events
  for select to authenticated
  using (
    public.app_is_active_user()
    and (public.app_is_role(4) or public.app_can_access_round_session(session_id))
  );
create policy round_checkpoint_events_insert_scoped on public.round_checkpoint_events
  for insert to authenticated
  with check (public.app_is_active_user() and public.app_can_manage_round_session(session_id));
create policy round_checkpoint_events_update_director on public.round_checkpoint_events
  for update to authenticated
  using (public.app_is_active_user() and public.app_is_role(4))
  with check (public.app_is_active_user() and public.app_is_role(4));
create policy round_checkpoint_events_delete_director on public.round_checkpoint_events
  for delete to authenticated using (public.app_is_active_user() and public.app_is_role(4));

grant select on public.users, public.rounds, public.round_sessions, public.round_checkpoint_events to authenticated;
grant insert, update, delete on public.round_sessions, public.round_checkpoint_events to authenticated;
grant all on public.users, public.rounds, public.round_sessions, public.round_checkpoint_events to service_role;
grant execute on all functions in schema auth to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
`;

const savedEnvironment = new Map<string, string | undefined>()
const temporaryEnvironment = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SECRET_KEY",
  "POSTGRES_USER",
  "POSTGRES_PASSWORD",
  "POSTGRES_DB",
  "GOTRUE_DB_DATABASE_URL",
  "GOTRUE_DB_DRIVER",
  "GOTRUE_JWT_SECRET",
  "GOTRUE_JWT_DEFAULT_GROUP_NAME",
  "GOTRUE_JWT_ADMIN_ROLES",
  "GOTRUE_API_HOST",
  "GOTRUE_API_PORT",
  "API_EXTERNAL_URL",
  "GOTRUE_SITE_URL",
  "GOTRUE_URI_ALLOW_LIST",
  "GOTRUE_DISABLE_SIGNUP",
  "GOTRUE_EXTERNAL_EMAIL_ENABLED",
  "GOTRUE_MAILER_AUTOCONFIRM",
  "GOTRUE_LOG_LEVEL",
  "PGRST_DB_URI",
  "PGRST_DB_SCHEMAS",
  "PGRST_DB_ANON_ROLE",
  "PGRST_JWT_SECRET",
  "PGRST_SERVER_PORT",
  "PGRST_LOG_LEVEL",
]

let networkName = ""
let postgresName = ""
let authName = ""
let restName = ""
let databaseName = ""
let proxyServer: Server | null = null
let testUrl = ""
let anonKey = ""
let serviceRoleKey = ""
let userA: { id: string; email: string; token: string } = { id: "", email: "", token: "" }
let userB: { id: string; email: string; token: string } = { id: "", email: "", token: "" }
let roundId = ""
let sessionId = ""

function base64Url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url")
}

function signApiKey(role: "anon" | "service_role", secret: string) {
  const issuedAt = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64Url(JSON.stringify({
    iss: "supabase",
    aud: "authenticated",
    role,
    iat: issuedAt,
    exp: issuedAt + 3600,
  }))
  const signingInput = `${header}.${payload}`
  const signature = createHmac("sha256", secret).update(signingInput).digest("base64url")
  return `${signingInput}.${signature}`
}

async function docker(args: string[]) {
  try {
    const { stdout } = await execFileAsync("docker", args, { env: process.env, maxBuffer: 4 * 1024 * 1024 })
    return stdout.trim()
  } catch {
    throw new Error(`Local integration Docker command failed: ${args[0] ?? "unknown"}`)
  }
}

async function dockerSql(sql: string, additionalSecrets: string[] = []) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("docker", [
      "exec", "-i", postgresName, "psql", "-U", "supabase_admin", "-d", databaseName, "-v", "ON_ERROR_STOP=1",
    ], { env: process.env, stdio: ["pipe", "ignore", "pipe"] })
    let stderr = ""
    child.stderr.on("data", chunk => { stderr += chunk })
    child.on("error", () => reject(new Error("Local integration SQL setup could not start.")))
    child.on("close", code => {
      if (code === 0) {
        resolve()
        return
      }
      const safeError = [process.env.POSTGRES_PASSWORD, ...additionalSecrets]
        .filter((secret): secret is string => Boolean(secret))
        .reduce((message, secret) => message.replaceAll(secret, "<redacted>"), stderr)
        .trim()
        .slice(0, 500)
      reject(new Error(`Local integration SQL setup failed${safeError ? `: ${safeError}` : "."}`))
    })
    child.stdin.end(sql)
  })
}

async function safeAuthDiagnostics(additionalSecrets: string[] = []) {
  try {
    const logs = [
      await docker(["logs", "--tail", "30", authName]),
      await docker(["logs", "--tail", "30", postgresName]),
    ].join("\n")
    const secrets = [
      process.env.POSTGRES_PASSWORD,
      process.env.GOTRUE_DB_DATABASE_URL,
      process.env.GOTRUE_JWT_SECRET,
      serviceRoleKey,
      anonKey,
      ...additionalSecrets,
    ].filter((secret): secret is string => Boolean(secret))
    return logs.split(/\r?\n/)
      .filter(line => /error|fatal|statement/i.test(line))
      .map(line => secrets.reduce((message, secret) => message.replaceAll(secret, "<redacted>"), line))
      .join("\n")
  } catch {
    return ""
  }
}

async function waitForPostgres() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      await docker(["exec", postgresName, "pg_isready", "-h", "127.0.0.1", "-U", "supabase_admin", "-d", "postgres"])
      return
    } catch {
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }
  throw new Error("Isolated local PostgreSQL did not become ready.")
}

async function publishedLoopbackPort(container: string, portKey: string) {
  const inspect = JSON.parse(await docker(["inspect", container])) as Array<{
    NetworkSettings?: { Ports?: Record<string, Array<{ HostIp: string; HostPort: string }> | null> }
  }>
  const bindings = inspect[0]?.NetworkSettings?.Ports?.[portKey]
  if (!Array.isArray(bindings) || bindings.length !== 1 || bindings[0]?.HostIp !== "127.0.0.1") {
    throw new Error(`Temporary service ${container} is not bound exclusively to 127.0.0.1.`)
  }
  return bindings[0].HostPort
}

async function waitForHttp(url: string) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (response.ok) return
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  throw new Error("An isolated local Supabase service did not become ready.")
}

async function createProxy(authPort: string, restPort: string) {
  proxyServer = createServer((incoming, outgoing) => {
    const requestUrl = incoming.url ?? "/"
    const isAuth = requestUrl.startsWith("/auth/v1")
    const isRest = requestUrl.startsWith("/rest/v1")
    if (!isAuth && !isRest) {
      outgoing.writeHead(404).end()
      return
    }

    const prefix = isAuth ? "/auth/v1" : "/rest/v1"
    const path = requestUrl.slice(prefix.length) || "/"
    const upstreamUrl = new URL(path, `http://127.0.0.1:${isAuth ? authPort : restPort}`)
    const headers = { ...incoming.headers, host: upstreamUrl.host }
    delete headers.connection
    const upstream = httpRequest(upstreamUrl, { method: incoming.method, headers }, response => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers)
      response.pipe(outgoing)
    })
    upstream.on("error", () => outgoing.writeHead(502).end())
    incoming.pipe(upstream)
  })

  await new Promise<void>((resolve, reject) => {
    proxyServer?.once("error", reject)
    proxyServer?.listen(0, "127.0.0.1", resolve)
  })
  const address = proxyServer.address()
  if (!address || typeof address === "string") throw new Error("Local integration proxy failed to bind.")
  return `http://127.0.0.1:${address.port}`
}

function routeRequest(body: Record<string, unknown>, token: string, route: string) {
  return new Request(`http://localhost${route}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  })
}

async function restRows(table: string, token: string) {
  const response = await fetch(`${testUrl}/rest/v1/${table}?select=id`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`Authenticated RLS read failed for ${table} (${response.status}): ${body}`)
  return JSON.parse(body) as Array<{ id: string }>
}

integrationDescribe("round sessions with local Supabase Auth and RLS", () => {
  beforeAll(async () => {
    for (const name of temporaryEnvironment) savedEnvironment.set(name, process.env[name])

    const suffix = randomBytes(4).toString("hex")
    networkName = `round-authrls-${suffix}`
    postgresName = `${networkName}-pg`
    authName = `${networkName}-auth`
    restName = `${networkName}-rest`
    databaseName = `test_round_authrls_${suffix}`
    const authenticatorPassword = randomBytes(32).toString("hex")
    const jwtSecret = randomBytes(48).toString("base64url")

    process.env.POSTGRES_USER = "supabase_admin"
    process.env.POSTGRES_PASSWORD = randomBytes(32).toString("hex")
    process.env.POSTGRES_DB = "postgres"
    await docker(["network", "create", networkName])
    await docker([
      "run", "-d", "--name", postgresName, "--network", networkName,
      "--env", "POSTGRES_USER", "--env", "POSTGRES_PASSWORD", "--env", "POSTGRES_DB",
      DB_IMAGE,
    ])
    await waitForPostgres()
    await docker([
      "exec", postgresName, "psql", "-U", "supabase_admin", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-c", `create database ${databaseName};`,
    ])
    await docker(["exec", postgresName, "psql", "-U", "supabase_admin", "-d", databaseName, "-v", "ON_ERROR_STOP=1", "-c", "create schema auth authorization supabase_admin;"])
    await docker([
      "exec", postgresName, "psql", "-U", "supabase_admin", "-d", databaseName,
      "-v", "ON_ERROR_STOP=1", "-c", "alter role supabase_admin set search_path = auth, public;",
    ])

    process.env.GOTRUE_DB_DATABASE_URL = `postgres://supabase_admin:${process.env.POSTGRES_PASSWORD}@${postgresName}:5432/${databaseName}?sslmode=disable`
    process.env.GOTRUE_DB_DRIVER = "postgres"
    process.env.GOTRUE_JWT_SECRET = jwtSecret
    process.env.GOTRUE_JWT_DEFAULT_GROUP_NAME = "authenticated"
    process.env.GOTRUE_JWT_ADMIN_ROLES = "service_role"
    process.env.GOTRUE_API_HOST = "0.0.0.0"
    process.env.GOTRUE_API_PORT = "9999"
    process.env.API_EXTERNAL_URL = "http://127.0.0.1"
    process.env.GOTRUE_SITE_URL = "http://127.0.0.1"
    process.env.GOTRUE_URI_ALLOW_LIST = "http://127.0.0.1"
    process.env.GOTRUE_DISABLE_SIGNUP = "false"
    process.env.GOTRUE_EXTERNAL_EMAIL_ENABLED = "true"
    process.env.GOTRUE_MAILER_AUTOCONFIRM = "true"
    process.env.GOTRUE_LOG_LEVEL = "debug"
    await docker([
      "run", "-d", "--name", authName, "--network", networkName, "--publish", "127.0.0.1::9999",
      ...[
        "GOTRUE_DB_DATABASE_URL", "GOTRUE_DB_DRIVER", "GOTRUE_JWT_SECRET", "GOTRUE_JWT_ADMIN_ROLES",
        "GOTRUE_JWT_DEFAULT_GROUP_NAME",
        "GOTRUE_API_HOST", "GOTRUE_API_PORT", "API_EXTERNAL_URL", "GOTRUE_SITE_URL",
        "GOTRUE_URI_ALLOW_LIST", "GOTRUE_DISABLE_SIGNUP", "GOTRUE_EXTERNAL_EMAIL_ENABLED",
        "GOTRUE_MAILER_AUTOCONFIRM", "GOTRUE_LOG_LEVEL",
      ].flatMap(name => ["--env", name]),
      AUTH_IMAGE,
    ])
    const authPort = await publishedLoopbackPort(authName, "9999/tcp")
    await waitForHttp(`http://127.0.0.1:${authPort}/health`)

    await dockerSql(schemaSql(authenticatorPassword), [authenticatorPassword])
    await docker([
      "exec", postgresName, "psql", "-U", "supabase_admin", "-d", databaseName,
      "-v", "ON_ERROR_STOP=1", "-c", "alter system set log_min_error_statement = 'error';",
    ])
    await docker([
      "exec", postgresName, "psql", "-U", "supabase_admin", "-d", databaseName,
      "-v", "ON_ERROR_STOP=1", "-c", "select pg_reload_conf();",
    ])
    const serviceKeySecret = jwtSecret
    anonKey = signApiKey("anon", serviceKeySecret)
    serviceRoleKey = signApiKey("service_role", serviceKeySecret)
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = anonKey
    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRoleKey
    process.env.SUPABASE_SECRET_KEY = ""
    process.env.PGRST_DB_URI = `postgres://authenticator:${authenticatorPassword}@${postgresName}:5432/${databaseName}?sslmode=disable`
    process.env.PGRST_DB_SCHEMAS = "public"
    process.env.PGRST_DB_ANON_ROLE = "anon"
    process.env.PGRST_JWT_SECRET = jwtSecret
    process.env.PGRST_SERVER_PORT = "3000"
    process.env.PGRST_LOG_LEVEL = "error"
    await docker([
      "run", "-d", "--name", restName, "--network", networkName, "--publish", "127.0.0.1::3000",
      ...[
        "PGRST_DB_URI", "PGRST_DB_SCHEMAS", "PGRST_DB_ANON_ROLE", "PGRST_JWT_SECRET",
        "PGRST_SERVER_PORT", "PGRST_LOG_LEVEL",
      ].flatMap(name => ["--env", name]),
      REST_IMAGE,
    ])
    const restPort = await publishedLoopbackPort(restName, "3000/tcp")
    await waitForHttp(`http://127.0.0.1:${restPort}/`)

    testUrl = await createProxy(authPort, restPort)
    process.env.NEXT_PUBLIC_SUPABASE_URL = testUrl
    const adminClient = createClient(testUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })

    const userPassword = randomBytes(24).toString("base64url")
    const anonClient = createClient(testUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
    const users = await Promise.all([0, 1].map(async index => {
      const email = `round-authrls-${suffix}-${index}@example.test`
      const { data, error } = await anonClient.auth.signUp({ email, password: userPassword })
      if (error || !data.user) {
        const diagnostics = await safeAuthDiagnostics([email, userPassword])
        const authSchemaState = await docker([
          "exec", postgresName, "psql", "-U", "supabase_admin", "-d", databaseName, "-At",
          "-c", "select current_user, current_database(), (select rolsuper from pg_roles where rolname = current_user), has_schema_privilege(current_user, 'auth', 'usage'), has_table_privilege(current_user, 'auth.users', 'select'), to_regclass('auth.users') is not null;",
        ]).catch(() => "unavailable")
        throw new Error(
          `Could not sign up an isolated local Auth user: ${error?.message ?? "no user returned"}`
          + ` (HTTP ${error?.status ?? "unknown"}, code ${error?.code ?? "unknown"}, auth schema ${authSchemaState})`
          + (diagnostics ? `\n${diagnostics}` : "")
        )
      }
      if (!data.session) throw new Error("Local Supabase Auth did not return a confirmed user session.")
      return { user: data.user, email, token: data.session.access_token }
    }))
    userA = { id: users[0].user.id, email: users[0].email, token: users[0].token }
    userB = { id: users[1].user.id, email: users[1].email, token: users[1].token }

    const profileRows = users.map(({ user, email }) => ({
      id: user.id,
      email,
      first_name: "Local test officer",
      status: "Active",
      role_level: 3,
      custom_permissions: [],
    }))
    const { error: profileError } = await adminClient.from("users").insert(profileRows)
    if (profileError) throw new Error("Could not create isolated local user profiles.")

    roundId = randomUUID()
    const { error: roundError } = await adminClient.from("rounds").insert({
      id: roundId,
      name: "Local test round",
      post: "Local test post",
      status: "active",
      checkpoints: [{
        name: "Local checkpoint",
        qrCodes: ["local-token"],
      }],
    })
    if (roundError) throw new Error("Could not create the isolated local test round.")
  }, 240_000)

  afterAll(async () => {
    await new Promise<void>(resolve => {
      if (!proxyServer) return resolve()
      proxyServer.close(() => resolve())
      proxyServer = null
    })

    for (const container of [restName, authName, postgresName]) {
      if (container) await docker(["rm", "-f", "-v", container]).catch(() => undefined)
    }
    if (networkName) await docker(["network", "rm", networkName]).catch(() => undefined)

    for (const name of temporaryEnvironment) {
      const value = savedEnvironment.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }, 60_000)

  it("uses real Auth for idempotent round starts and events, while RLS scopes authenticated reads and writes", async () => {
    const startedAt = "2026-11-02T18:00:00.000Z"
    const startBody = {
      roundId,
      roundName: "Local test round",
      postName: "Local test post",
      startedAt,
      checkpointsTotal: 2,
      idempotencyKey: `start-${randomUUID()}`,
    }
    const startPath = "/api/rounds/sessions/start"
    const startedResponse = await startRoundSession(routeRequest(startBody, userA.token, startPath))
    const started = await startedResponse.json()
    expect(startedResponse.status, JSON.stringify(started)).toBe(200)
    expect(started).toMatchObject({ ok: true })
    expect(typeof started.sessionId).toBe("string")
    sessionId = started.sessionId

    const startRetry = await startRoundSession(routeRequest(startBody, userA.token, startPath))
    expect(startRetry.status).toBe(200)
    await expect(startRetry.json()).resolves.toMatchObject({
      ok: true,
      sessionId,
      idempotent: true,
    })

    const capturedAt = "2026-11-02T18:01:00.000Z"
    const eventBody = {
      roundId,
      checkpointId: "cp-1",
      checkpointName: "Local checkpoint",
      eventType: "checkpoint_match",
      token: "local-token",
      capturedAt,
      idempotencyKey: `event-${randomUUID()}`,
    }
    const eventPath = `/api/rounds/sessions/${sessionId}/event`
    const eventRequest = () => routeRequest(eventBody, userA.token, eventPath)
    const eventResponse = await createRoundEvent(eventRequest(), { params: Promise.resolve({ sessionId }) })
    expect(eventResponse.status).toBe(200)
    await expect(eventResponse.json()).resolves.toMatchObject({ ok: true })

    const eventRetry = await createRoundEvent(eventRequest(), { params: Promise.resolve({ sessionId }) })
    expect(eventRetry.status).toBe(200)
    await expect(eventRetry.json()).resolves.toMatchObject({ ok: true, idempotent: true })

    const unauthorizedReplay = await createRoundEvent(
      routeRequest(eventBody, userB.token, eventPath),
      { params: Promise.resolve({ sessionId }) }
    )
    expect(unauthorizedReplay.status).toBe(403)

    const visibleSessionsA = await restRows("round_sessions", userA.token)
    const visibleSessionsB = await restRows("round_sessions", userB.token)
    expect(visibleSessionsA.map(row => row.id)).toContain(sessionId)
    expect(visibleSessionsB.map(row => row.id)).not.toContain(sessionId)

    const visibleEventsA = await restRows("round_checkpoint_events", userA.token)
    const visibleEventsB = await restRows("round_checkpoint_events", userB.token)
    expect(visibleEventsA).toHaveLength(1)
    expect(visibleEventsB).toHaveLength(0)

    const deniedInsert = await fetch(`${testUrl}/rest/v1/round_sessions`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${userA.token}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        round_id: roundId,
        officer_id: userB.id,
        status: "in_progress",
        started_at: startedAt,
        idempotency_key: `forbidden-${randomUUID()}`,
      }),
    })
    expect(deniedInsert.status).toBeGreaterThanOrEqual(400)
  }, 120_000)
})
