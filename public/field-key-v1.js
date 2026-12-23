const encoder = new TextEncoder()
const name = "ho_field_v1"
const lifetime = 24 * 60 * 60 * 1000

function authorize(owner) {
  const current = JSON.parse(localStorage.getItem("ho_offline_owner_context_v1") || "{}")
  if (!owner.userId || owner.userId !== current.userId || owner.generation !== current.generation) {
    throw Error("La sesión cambió.")
  }
}

async function derive(secret, salt) {
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveKey"])
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

export async function prepare(owner, secret, catalog) {
  authorize(owner)
  if (secret.trim().length < 12) throw Error("Use al menos 12 caracteres.")
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(secret, salt)
  const expires = Date.now() + lifetime
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
    encoder.encode(JSON.stringify({ ...catalog, ...owner, expires })))
  const chunks = new Uint8Array(encrypted)
  let binary = ""
  for (let i = 0; i < chunks.length; i += 8192) binary += String.fromCharCode(...chunks.subarray(i, i + 8192))
  authorize(owner)
  localStorage.setItem(name, JSON.stringify({ salt: [...salt], iv: [...iv], cipher: btoa(binary) }))
  return expires
}

export async function unlock(secret) {
  const item = JSON.parse(localStorage.getItem(name) || "null")
  if (!item) throw Error("Primero activá el modo sin señal desde Revisión en Sitio con internet.")
  const key = await derive(secret, new Uint8Array(item.salt))
  const bytes = Uint8Array.from(atob(item.cipher), c => c.charCodeAt(0))
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(item.iv) }, key, bytes)
  const catalog = JSON.parse(new TextDecoder().decode(data))
  checkAccess(catalog)
  return catalog
}

export function checkAccess(catalog) {
  authorize(catalog)
  if (!Number.isFinite(catalog.expires) || catalog.expires <= Date.now() || catalog.expires > Date.now() + lifetime) {
    throw Error("Acceso vencido. Volvé a activarlo con internet.")
  }
}
