const encoder = new TextEncoder()
const name = "ho_field_v1"
const lifetime = 24 * 60 * 60 * 1000

function authorize(owner) {
  const current = JSON.parse(localStorage.getItem("ho_offline_owner_context_v1") || "{}")
  if (!owner.userId || owner.userId !== current.userId || owner.generation !== current.generation) {
    throw Error("La sesión cambió.")
  }
}

// Bind new catalogs to a non-exportable browser key. Copying localStorage alone
// must not give someone a way to test the account password on another device.
async function deviceSalt(salt, create) {
  const candidate = create && await crypto.subtle.generateKey(
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const deviceKey = await new Promise((resolve, reject) => {
    const request = indexedDB.open("ho-field-device", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("keys")
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction("keys", create ? "readwrite" : "readonly")
      db.close()
      const keys = tx.objectStore("keys")
      const read = keys.get("device")
      read.onsuccess = () => {
        if (!read.result && candidate) keys.add(candidate, "device")
      }
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve(read.result || candidate)
    }
  })
  if (!deviceKey) throw Error("Volvé a configurar este dispositivo con internet.")
  return crypto.subtle.sign("HMAC", deviceKey, salt)
}

async function derive(secret, salt) {
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveKey"])
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

export async function prepare(owner, secret, catalog) {
  authorize(owner)
  if (secret.length < 8) throw Error("Actualizá tu clave de ingreso a 8 caracteres o más.")
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(secret, await deviceSalt(salt, true))
  const expires = Date.now() + lifetime
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
    encoder.encode(JSON.stringify({ ...catalog, ...owner, expires })))
  const chunks = new Uint8Array(encrypted)
  let binary = ""
  for (let i = 0; i < chunks.length; i += 8192) binary += String.fromCharCode(...chunks.subarray(i, i + 8192))
  authorize(owner)
  localStorage.setItem(name, JSON.stringify({ deviceBound: true, salt: [...salt], iv: [...iv], cipher: btoa(binary) }))
  return expires
}

export async function unlock(secret) {
  const item = JSON.parse(localStorage.getItem(name) || "null")
  if (!item) throw Error("Primero activá el modo sin señal desde Configuración → Configurar dispositivo con internet.")
  const salt = new Uint8Array(item.salt)
  // Older catalogs keep working with the original phrase until they expire.
  const key = await derive(secret, item.deviceBound ? await deviceSalt(salt, false) : salt)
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
