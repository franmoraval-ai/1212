import { getOfflineOwnerContext, type OfflineOwnerContext } from "./offline-owner"

export const supervisionChange = "ho:supervision-outbox"
export type Entry = {
  owner: string
  id: string
  data: Record<string, unknown>
  saved: number
  problem?: string
  attempts?: number
  next?: number
}
export function sameOwner(owner: OfflineOwnerContext) {
  const current = getOfflineOwnerContext()
  return !!owner.userId && owner.userId === current.userId && owner.generation === current.generation
}

function openStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ho-supervision-v1", 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore("entries", { keyPath: ["owner", "id"] }).createIndex("owner", "owner")
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function access<T>(owner: OfflineOwnerContext, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openStore()
  try {
    if (!sameOwner(owner)) throw new Error("Cambió la sesión")
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("entries", mode)
      tx.onabort = () => reject(tx.error ?? new Error("Operación interrumpida"))
      const request = run(tx.objectStore("entries"))
      tx.oncomplete = () => resolve(request.result)
    })
  } finally { db.close() }
}

export async function readDraft(owner: OfflineOwnerContext): Promise<Entry | undefined> {
  return access(owner, "readonly", store => store.get([owner.userId!, "draft"]))
}
export async function pendingEntries(owner: OfflineOwnerContext): Promise<Entry[]> {
  const items: Entry[] = await access(owner, "readonly", store => store.index("owner").getAll(owner.userId!))
  return items.filter(item => item.id !== "draft").sort((a,b) => a.saved - b.saved)
}

export async function writeEntry(owner: OfflineOwnerContext, entry: Entry, submit = false) {
  if (entry.owner !== owner.userId) throw new Error("Propietario incorrecto")
  await access(owner, "readwrite", store => {
    if (submit) {
      store.delete([entry.owner, "draft"])
      return store.add(entry)
    }
    return store.put(entry)
  })
  if (entry.id !== "draft") window.dispatchEvent(new Event(supervisionChange))
}

export async function removeEntry(owner: OfflineOwnerContext, id: string) {
  await access(owner, "readwrite", store => store.delete([owner.userId!, id]))
  window.dispatchEvent(new Event(supervisionChange))
}
