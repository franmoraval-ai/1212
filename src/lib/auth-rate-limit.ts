import { createHmac } from "node:crypto"
import { getAdminClient } from "@/lib/server-auth"

type AuthRateLimitDefaults = { limit: number; windowMs: number; enabled?: boolean }
type AuthRateLimitConfig = { limit: number; windowMs: number; enabled: boolean }
type RateLimitResult = { ok: boolean; retryAfterSec: number; unavailable?: boolean }

function parsePositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseBoolean(value: string | undefined, fallback: boolean) {
  const normalized = String(value ?? "").trim().toLowerCase()
  if (!normalized) return fallback
  return ["1", "true", "yes", "on"].includes(normalized) ? true : ["0", "false", "no", "off"].includes(normalized) ? false : fallback
}

function normalizeScope(scope: string) {
  return String(scope || "auth").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "auth"
}

export function readAuthRateLimitConfig(scope: string, defaults: AuthRateLimitDefaults): AuthRateLimitConfig {
  const prefix = `AUTH_RATE_LIMIT_${normalizeScope(scope).toUpperCase().replace(/-/g, "_")}`
  return {
    enabled: parseBoolean(process.env.AUTH_RATE_LIMIT_ENABLED, true) && parseBoolean(process.env[`${prefix}_ENABLED`], defaults.enabled ?? true),
    limit: parsePositiveInt(process.env[`${prefix}_LIMIT`], defaults.limit),
    windowMs: parsePositiveInt(process.env[`${prefix}_WINDOW_MS`], defaults.windowMs),
  }
}

// IP limiting remains opt-in until the direct-Vercel/proxy topology is documented.
export function getTrustedVercelIp(request: Request) {
  if (!parseBoolean(process.env.AUTH_RATE_LIMIT_TRUSTED_IP_ENABLED, false)) return null
  const value = String(request.headers.get("x-forwarded-for") ?? "").trim()
  const ip = value.split(",")[0]?.trim() || ""
  return ip && ip.length <= 128 ? ip : null
}

export function buildAuthRateLimitKey(request: Request, scope: string, identity?: string) {
  return `${normalizeScope(scope)}:${getTrustedVercelIp(request) ?? "no-trusted-ip"}:${String(identity ?? "anon").trim().toLowerCase() || "anon"}`
}

function hmacBucket(value: string) {
  const secret = String(process.env.AUTH_RATE_LIMIT_HMAC_SECRET ?? "")
  if (secret.length < 32) return null
  return createHmac("sha256", secret).update(value).digest("hex")
}

async function consumeBucket(scope: string, kind: "identity" | "ip" | "global", value: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const bucketKey = hmacBucket(`v1:${normalizeScope(scope)}:${kind}:${value}`)
  if (!bucketKey) return { ok: false, retryAfterSec: 60, unavailable: true }
  const { admin } = getAdminClient()
  if (!admin) return { ok: false, retryAfterSec: 60, unavailable: true }
  const { data, error } = await admin.rpc("consume_auth_rate_limit", {
    p_bucket_key: bucketKey,
    p_limit: Math.max(1, Math.floor(limit)),
    p_window_seconds: Math.max(1, Math.ceil(windowMs / 1000)),
  })
  const row = Array.isArray(data) ? data[0] : data
  if (error || !row || typeof row.allowed !== "boolean") return { ok: false, retryAfterSec: 60, unavailable: true }
  return { ok: row.allowed, retryAfterSec: Math.max(1, Number(row.retry_after_seconds) || 1) }
}

export async function consumeAuthRateLimit(input: { request: Request; scope: string; identity?: string; limit: number; windowMs: number; mode?: "all" | "global" | "identity" }): Promise<RateLimitResult> {
  const identity = String(input.identity ?? "anon").trim().toLowerCase() || "anon"
  const mode = input.mode ?? "all"
  const checks: Array<Promise<RateLimitResult>> = []
  if (mode !== "global") checks.push(consumeBucket(input.scope, "identity", identity, input.limit, input.windowMs))
  if (mode !== "identity") checks.push(consumeBucket(input.scope, "global", "all", Math.max(input.limit * 100, 1000), input.windowMs))
  const ip = getTrustedVercelIp(input.request)
  if (ip && mode !== "identity") checks.push(consumeBucket(input.scope, "ip", ip, Math.max(input.limit * 10, 100), input.windowMs))
  const results = await Promise.all(checks)
  const unavailable = results.find((result) => result.unavailable)
  if (unavailable) return unavailable
  const blocked = results.find((result) => !result.ok)
  return blocked ?? { ok: true, retryAfterSec: Math.max(...results.map((result) => result.retryAfterSec)) }
}
