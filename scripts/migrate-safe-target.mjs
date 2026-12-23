export const DOCKER_CONTAINER = "1212-idempotency-pg"
export const DOCKER_IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.166"
export function isAuthorizedDockerPostgres(container) {
  const mappings = container?.NetworkSettings?.Ports?.["5432/tcp"]
  return Boolean(container?.State?.Running && container?.Config?.Image === DOCKER_IMAGE && Array.isArray(mappings) && mappings.length === 1 && mappings[0]?.HostIp === "127.0.0.1" && mappings[0]?.HostPort === "55432")
}
export async function verifyDockerTarget(inspectDocker) {
  try {
    const container = JSON.parse(await inspectDocker(DOCKER_CONTAINER))
    if (!isAuthorizedDockerPostgres(container)) throw new Error("invalid Docker target")
    return container
  } catch { throw new Error("authorized Docker PostgreSQL container was not verified") }
}
