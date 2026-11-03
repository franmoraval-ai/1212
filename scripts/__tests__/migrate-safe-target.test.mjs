import { describe, expect, it } from "vitest"
import { isAuthorizedDockerPostgres, verifyDockerTarget } from "../migrate-safe-target.mjs"

const valid = () => ({ State: { Running: true }, Config: { Image: "public.ecr.aws/supabase/postgres:17.6.1.166" }, NetworkSettings: { Ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "55432" }] } } })
describe("migrate-safe Docker target", () => {
  it("accepts only the expected local mapping", () => expect(isAuthorizedDockerPostgres(valid())).toBe(true))
  it("rejects unsafe or malformed mappings", () => {
    const cases = [null, {}, { ...valid(), State: { Running: false } }, { ...valid(), Config: { Image: "other" } }, { ...valid(), NetworkSettings: { Ports: { "5432/tcp": [{ HostIp: "0.0.0.0", HostPort: "55432" }] } } }, { ...valid(), NetworkSettings: { Ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "9999" }] } } }, { ...valid(), NetworkSettings: { Ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "55432" }, { HostIp: "127.0.0.1", HostPort: "55433" }] } } }, { ...valid(), NetworkSettings: { Ports: {} } }]
    for (const value of cases) expect(isAuthorizedDockerPostgres(value)).toBe(false)
  })
  it("fails closed when Docker is unavailable or returns invalid JSON", async () => {
    await expect(verifyDockerTarget(async () => { throw new Error("missing") })).rejects.toThrow("not verified")
    await expect(verifyDockerTarget(async () => "not-json")).rejects.toThrow("not verified")
  })
})
