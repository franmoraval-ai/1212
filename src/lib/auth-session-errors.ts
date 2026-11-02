export function isInvalidRefreshTokenError(error: unknown) {
  const candidate = error as { message?: unknown; code?: unknown; name?: unknown } | null
  const message = String(candidate?.message ?? error ?? "").trim().toLowerCase()
  const code = String(candidate?.code ?? "").trim().toLowerCase()

  return code === "refresh_token_not_found"
    || message.includes("invalid refresh token")
    || message.includes("refresh token not found")
}