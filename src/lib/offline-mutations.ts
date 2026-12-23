import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchInternalApi } from "@/lib/internal-api";
import { getOfflineOwnerContext, getVerifiedOfflineOwner, quarantineLegacyOfflineRecords } from "@/lib/offline-owner";

const STORAGE_KEY = "ho_offline_mutation_queue_v1";
const DROPPED_STORAGE_KEY = "ho_offline_mutation_dead_letter_v1";
export const OFFLINE_MUTATIONS_CHANGED_EVENT = "ho:offline-mutations-changed";
const MAX_RETRY_ATTEMPTS = 8;
const MAX_LOCAL_MUTATION_BYTES = 2_000_000;
const OFFLINE_DEDUP_WINDOW_MS = 2 * 60 * 1000;
const DEDUP_IGNORED_FIELDS = new Set(["createdAt", "created_at", "updatedAt", "updated_at", "lastError", "attempts"]);

type MutationAction = "insert" | "update" | "delete";

type Primitive = string | number | boolean | null;

export interface OfflineMutation {
  id: string;
  ownerId?: string;
  table: string;
  action: MutationAction;
  payload?: Record<string, unknown> | Record<string, unknown>[];
  match?: Record<string, Primitive>;
  createdAt: string;
  attempts: number;
  lastError?: string;
  endpoint?: string;
}

export interface MutationRequest {
  table: string;
  action: MutationAction;
  payload?: Record<string, unknown> | Record<string, unknown>[];
  match?: Record<string, Primitive>;
  supervisionOwner?: ReturnType<typeof getOfflineOwnerContext>;
  forceQueue?: boolean;
  queueError?: string;
  endpoint?: string;
}

export interface MutationResult {
  ok: boolean;
  queued: boolean;
  error?: string;
}

export function getQueuedOfflineMutationsByTable<TPayload extends Record<string, unknown> = Record<string, unknown>>(table: string) {
  return readQueue().filter((item) => item.table === table).map((item) => ({
    ...item,
    payload: item.payload as TPayload | TPayload[] | undefined,
  }))
}

export interface DroppedOfflineMutation extends OfflineMutation {
  droppedAt: string;
  dropReason: string;
}

const SUPERVISIONS_COMPAT_COLUMNS = ["officer_phone", "evidence_bundle", "geo_risk"] as const;

type MutationErrorLike = { message?: string } | null;

function isBrowser() {
  return typeof window !== "undefined";
}

function readAllQueue(): OfflineMutation[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OfflineMutation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readQueue(ownerId = getOfflineOwnerContext().userId): OfflineMutation[] {
  const all = readAllQueue();
  const legacy = all.filter((item) => !item.ownerId);
  if (legacy.length && quarantineLegacyOfflineRecords(STORAGE_KEY, legacy)) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all.filter((item) => item.ownerId)));
  }
  return ownerId ? all.filter((item) => item.ownerId === ownerId) : [];
}

function saveQueue(ownerId: string, queue: OfflineMutation[], processedIds?: Set<string>) {
  if (!isBrowser()) return;
  const preserved = readAllQueue().filter((item) => item.ownerId !== ownerId || (processedIds !== undefined && !processedIds.has(item.id)));
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...preserved, ...queue]));
  window.dispatchEvent(new CustomEvent(OFFLINE_MUTATIONS_CHANGED_EVENT));
}

function readAllDroppedQueue(): DroppedOfflineMutation[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(DROPPED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DroppedOfflineMutation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readDroppedQueue(ownerId = getOfflineOwnerContext().userId) {
  const all = readAllDroppedQueue();
  const legacy = all.filter((item) => !item.ownerId);
  if (legacy.length && quarantineLegacyOfflineRecords(DROPPED_STORAGE_KEY, legacy)) {
    window.localStorage.setItem(DROPPED_STORAGE_KEY, JSON.stringify(all.filter((item) => item.ownerId)));
  }
  return ownerId ? all.filter((item) => item.ownerId === ownerId) : [];
}

function saveDroppedQueue(ownerId: string, queue: DroppedOfflineMutation[]) {
  if (!isBrowser()) return;
  const preserved = readAllDroppedQueue().filter((item) => item.ownerId !== ownerId);
  window.localStorage.setItem(DROPPED_STORAGE_KEY, JSON.stringify([...preserved, ...queue.slice(0, 200)]));
  window.dispatchEvent(new CustomEvent(OFFLINE_MUTATIONS_CHANGED_EVENT));
}

function quarantineDroppedMutation(item: OfflineMutation, reason: string) {
  if (!item.ownerId) return;
  const queue = readDroppedQueue(item.ownerId);
  queue.unshift({
    ...item,
    droppedAt: new Date().toISOString(),
    dropReason: reason,
    lastError: reason,
  });
  saveDroppedQueue(item.ownerId, queue);
}

export function getOfflineQueueSize() {
  return readQueue().length;
}

export function getDroppedOfflineQueueSize() {
  return readDroppedQueue().length;
}

export function getDroppedOfflineQueueSummary() {
  const summary = new Map<string, number>();
  for (const item of readDroppedQueue()) {
    const key = String(item.table ?? "desconocido").trim() || "desconocido";
    summary.set(key, (summary.get(key) ?? 0) + 1);
  }
  return Array.from(summary.entries()).map(([table, count]) => ({ table, count }));
}

export function getDroppedOfflineQueueItems() {
  return readDroppedQueue();
}

export function removeDroppedOfflineQueueItem(id: string) {
  const itemId = String(id).trim();
  if (!itemId) return;
  const ownerId = getOfflineOwnerContext().userId;
  if (ownerId) saveDroppedQueue(ownerId, readDroppedQueue(ownerId).filter((item) => item.id !== itemId));
}

export function clearDroppedOfflineQueue() {
  const ownerId = getOfflineOwnerContext().userId;
  if (ownerId) saveDroppedQueue(ownerId, []);
}

function isConnectivityError(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("load failed") ||
    normalized.includes("failed to fetch") ||
    normalized.includes("network") ||
    normalized.includes("internet") ||
    normalized.includes("offline") ||
    normalized.includes("timed out") ||
    normalized.includes("fetch")
  );
}

function isRetryableMutationError(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("service unavailable") ||
    normalized.includes("temporarily unavailable") ||
    normalized.includes("temporarily down") ||
    normalized.includes("bad gateway") ||
    normalized.includes("gateway timeout") ||
    normalized.includes("internal server error") ||
    normalized.includes("connection terminated unexpectedly") ||
    normalized.includes("server closed the connection unexpectedly")
  );
}

function getErrorMessage(error: unknown) {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object" && "message" in error) {
    return String((error as { message?: unknown }).message ?? "");
  }
  return String(error);
}

function isSchemaCompatibilityError(message: string) {
  const normalized = message.toLowerCase();
  return SUPERVISIONS_COMPAT_COLUMNS.some((column) => normalized.includes(column));
}

function isDuplicateLikeError(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("duplicate supervision submission detected") ||
    normalized.includes("duplicate key value") ||
    normalized.includes("already exists")
  );
}

function isPermanentMutationError(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("permission denied") ||
    normalized.includes("row-level security") ||
    normalized.includes("violates row-level security") ||
    normalized.includes("invalid input syntax") ||
    normalized.includes("violates") ||
    normalized.includes("null value") ||
    normalized.includes("does not exist") ||
    normalized.includes("column")
  );
}

function isObjectPayload(payload: MutationRequest["payload"]): payload is Record<string, unknown> {
  return !!payload && !Array.isArray(payload) && typeof payload === "object";
}

function getSerializedSizeBytes(value: unknown) {
  try {
    return new Blob([JSON.stringify(value)]).size;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

function exceedsOfflineStorageLimit(request: MutationRequest) {
  if (request.action !== "insert" && request.action !== "update") return false;
  if (request.table !== "round_reports" && request.table !== "supervisions") return false;
  return getSerializedSizeBytes(request.payload) > MAX_LOCAL_MUTATION_BYTES;
}

function buildSupervisionCompatPayload(payload: MutationRequest["payload"]) {
  if (!isObjectPayload(payload)) return payload;
  const fallback = { ...payload };
  for (const key of SUPERVISIONS_COMPAT_COLUMNS) {
    delete fallback[key];
  }
  return fallback;
}

function getInsertPayloadId(payload: MutationRequest["payload"]) {
  if (!isObjectPayload(payload)) return null;
  const rawId = payload.id;
  if (typeof rawId !== "string") return null;
  const id = rawId.trim();
  return id || null;
}

function normalizeDedupValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeDedupValue(item));
  }

  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !DEDUP_IGNORED_FIELDS.has(key))
      .sort(([left], [right]) => left.localeCompare(right))
      .reduce<Record<string, unknown>>((result, [key, entryValue]) => {
        result[key] = normalizeDedupValue(entryValue);
        return result;
      }, {});
  }

  return value;
}

function buildMutationFingerprint(request: Pick<MutationRequest, "table" | "action" | "payload" | "match">) {
  const explicitInsertId = request.action === "insert" ? getInsertPayloadId(request.payload) : null;
  if (explicitInsertId) {
    return `insert:${request.table}:id:${explicitInsertId}`;
  }

  return JSON.stringify({
    table: request.table,
    action: request.action,
    payload: normalizeDedupValue(request.payload),
    match: normalizeDedupValue(request.match),
  });
}

function isRecentDuplicateMutation(item: OfflineMutation, request: MutationRequest, nowMs: number) {
  const itemCreatedAt = new Date(item.createdAt).getTime();
  if (!Number.isFinite(itemCreatedAt) || nowMs - itemCreatedAt > OFFLINE_DEDUP_WINDOW_MS) {
    return false;
  }

  return buildMutationFingerprint(item) === buildMutationFingerprint(request);
}

function queueMutation(request: MutationRequest, ownerId: string, error?: string): OfflineMutation | null {
  const queue = readQueue(ownerId);
  const nowMs = Date.now();

  const existing = queue.find((item) => isRecentDuplicateMutation(item, request, nowMs));
  if (existing) {
    existing.lastError = error ?? existing.lastError;
    try {
      saveQueue(ownerId, queue);
    } catch {
      return null;
    }
    return existing;
  }

  const item: OfflineMutation = {
    id: `${nowMs}-${Math.random().toString(36).slice(2, 10)}`,
    ownerId,
    table: request.table,
    action: request.action,
    payload: request.payload,
    match: request.match,
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: error,
    endpoint: request.endpoint,
  };

  if (request.table === "round_reports") {
    queue.unshift(item);
  } else {
    queue.push(item);
  }
  try {
    saveQueue(ownerId, queue);
  } catch {
    return null;
  }
  return item;
}

function getOfflineMutationPriority(item: OfflineMutation) {
  if (item.table === "round_reports") {
    if (item.action === "insert") return 0;
    if (item.action === "update") return 1;
    return 2;
  }
  return 3;
}

async function executeOnline(supabase: SupabaseClient, request: MutationRequest): Promise<MutationErrorLike> {
  try {
    if (request.endpoint) {
      let payload = request.payload;
      if (request.table === "supervisions" && request.action === "insert" && request.endpoint === "/api/supervisions" && isObjectPayload(payload)) {
        // Older owned queue items include this server-managed field. Keep the stored
        // evidence intact and let the authenticated API assign supervisor identity.
        payload = { ...payload };
        delete payload.supervisor_id;
      }
      const response = await fetchInternalApi(supabase, request.endpoint, {
        method: request.action === "insert" ? "POST" : request.action === "update" ? "PATCH" : "DELETE",
        body: JSON.stringify(payload ?? {}),
        ...(request.supervisionOwner ? { supervisionOwner: request.supervisionOwner } : {}),
      });
      if (response.ok && !request.supervisionOwner) return null;
      const body = (await response.json().catch(() => null)) as { error?: unknown; ok?: boolean; id?: string } | null;
      if (response.ok && body?.ok && body.id && body.id === getInsertPayloadId(payload)) return null;
      return { message: String(body?.error ?? `HTTP ${response.status}`) };
    }

    if (request.action === "insert") {
      const { error } = await supabase.from(request.table).insert(request.payload ?? {});
      return error;
    }

    if (request.action === "update") {
      let query = supabase.from(request.table).update(request.payload ?? {});
      for (const [key, value] of Object.entries(request.match ?? {})) {
        query = query.eq(key, value);
      }
      const { error } = await query;
      return error;
    }

    let query = supabase.from(request.table).delete();
    for (const [key, value] of Object.entries(request.match ?? {})) {
      query = query.eq(key, value);
    }
    const { error } = await query;
    return error;
  } catch (error) {
    return { message: getErrorMessage(error) || "Error inesperado ejecutando mutacion." };
  }
}

async function executeOnlineWithCompatibility(supabase: SupabaseClient, request: MutationRequest): Promise<MutationErrorLike> {
  let error = await executeOnline(supabase, request);
  if (!error) return null;

  const message = getErrorMessage(error);
  if (
    request.table === "supervisions" &&
    request.action === "insert" &&
    !request.endpoint && isSchemaCompatibilityError(message)
  ) {
    error = await executeOnline(supabase, {
      ...request,
      payload: buildSupervisionCompatPayload(request.payload),
    });
  }

  return error;
}

export async function runMutationWithOffline(
  supabase: SupabaseClient,
  request: MutationRequest
): Promise<MutationResult> {
  const online = !isBrowser() || window.navigator.onLine;

  if (exceedsOfflineStorageLimit(request)) {
    return {
      ok: false,
      queued: false,
      error: "La boleta es demasiado pesada para guardarse offline en este dispositivo. Reduzca fotos o recupere conexión antes de guardar.",
    };
  }

  if (!online || request.forceQueue) {
    const owner = await getVerifiedOfflineOwner(supabase);
    if (!owner) return { ok: false, queued: false, error: "No hay una sesión autenticada disponible para guardar esta operación offline." };
    const queued = queueMutation(request, owner.userId!, request.queueError || (!online ? "offline" : "forced-queue"));
    if (!queued) {
      return {
        ok: false,
        queued: false,
        error: "No hay espacio local para guardar la operación offline. Sincronice o elimine evidencia antes de continuar.",
      };
    }
    return { ok: true, queued: true };
  }

  const error = await executeOnlineWithCompatibility(supabase, request);
  if (!error) return { ok: true, queued: false };

  const message = getErrorMessage(error);
  if (isConnectivityError(message) || isRetryableMutationError(message)) {
    const owner = await getVerifiedOfflineOwner(supabase);
    if (!owner) return { ok: false, queued: false, error: "La sesión cambió antes de poder guardar la operación offline." };
    const queued = queueMutation(request, owner.userId!, message);
    if (!queued) {
      return {
        ok: false,
        queued: false,
        error: "Se perdió la conexión y no hubo espacio local para encolar la operación. Reintente con menos evidencia o recupere señal.",
      };
    }
    return { ok: true, queued: true };
  }

  return { ok: false, queued: false, error: message || "No se pudo ejecutar la operación." };
}

export async function flushOfflineMutations(supabase: SupabaseClient) {
  const owner = await getVerifiedOfflineOwner(supabase);
  if (!owner) return { synced: 0, failed: 0, pending: 0, dropped: 0 };
  const queue = readQueue(owner.userId);
  if (!queue.length) return { synced: 0, failed: 0, pending: 0, dropped: 0 };

  let synced = 0;
  let failed = 0;
  let dropped = 0;
  const pending: OfflineMutation[] = [];

  const prioritizedQueue = [...queue].sort((left, right) => {
    const byPriority = getOfflineMutationPriority(left) - getOfflineMutationPriority(right);
    if (byPriority !== 0) return byPriority;
    return new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
  });

  for (const item of prioritizedQueue) {
    const currentOwner = await getVerifiedOfflineOwner(supabase);
    if (!currentOwner || currentOwner.userId !== owner.userId || currentOwner.generation !== owner.generation) {
      return { synced, failed, pending: readQueue(owner.userId).length, dropped };
    }
    const supervision = item.table === "supervisions" && item.action === "insert" && item.endpoint === "/api/supervisions";
    const error = await executeOnlineWithCompatibility(supabase, {
      ...(supervision ? { supervisionOwner: owner } : {}),
      table: item.table,
      action: item.action,
      payload: item.payload,
      match: item.match,
      endpoint: item.endpoint,
    });

    if (!error) {
      synced += 1;
      continue;
    }

    const message = getErrorMessage(error);
    if (!supervision && isDuplicateLikeError(message)) {
      // Duplicados bloqueados por BD se consideran sincronizados para liberar cola.
      synced += 1;
      continue;
    }

    const nextAttempts = item.attempts + 1;
    if (supervision && !isPermanentMutationError(message) && !isDuplicateLikeError(message)) {
      pending.push({ ...item, attempts: nextAttempts, lastError: message });
      failed += 1;
      continue;
    }

    if (isConnectivityError(message)) {
      if (nextAttempts < MAX_RETRY_ATTEMPTS) {
        pending.push({ ...item, attempts: nextAttempts, lastError: message });
      } else {
        quarantineDroppedMutation(item, message || "Exceso de reintentos por conectividad.");
        dropped += 1;
      }
      failed += 1;
      continue;
    }

    if ((supervision && isDuplicateLikeError(message)) || isPermanentMutationError(message) || nextAttempts >= MAX_RETRY_ATTEMPTS) {
      quarantineDroppedMutation(item, message || "Error permanente en sincronización offline.");
      dropped += 1;
      failed += 1;
      continue;
    }

    pending.push({ ...item, attempts: nextAttempts, lastError: message });
    failed += 1;
  }

  saveQueue(owner.userId!, pending, new Set(queue.map((item) => item.id)));
  return { synced, failed, pending: pending.length, dropped };
}

export async function retryReviewedSupervision(supabase: SupabaseClient, id: string) {
  const owner = await getVerifiedOfflineOwner(supabase);
  if (!owner?.userId) return false;
  const item = readDroppedQueue(owner.userId).find(row => row.id === id);
  if (!item || item.table !== "supervisions" || item.action !== "insert" ||
      item.endpoint !== "/api/supervisions" || !getInsertPayloadId(item.payload)) return false;
  const current = getOfflineOwnerContext();
  if (current.userId !== owner.userId || current.generation !== owner.generation) return false;
  const queued = queueMutation(item, owner.userId);
  if (!queued) return false;
  removeDroppedOfflineQueueItem(id);
  return true;
}
