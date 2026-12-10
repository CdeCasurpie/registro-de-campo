import * as SecureStore from "expo-secure-store";
import { AuditEvent, Catalogs, Option } from "./model";
import { acknowledgeEvents, getCatalogs, pendingEvents, putCatalogs, recordError } from "./store";

const url = (process.env.EXPO_PUBLIC_API_URL ?? "").trim().replace(/\/+$/, "");
export const hasServer = /^https:\/\/[^/]+(?:\/.*)?$/.test(url) || (__DEV__ && /^http:\/\/[^/]+/.test(url));
const key = "autoinspect.pairing";
const aliasKey = "autoinspect.technician";
export type Pairing = { token: string; alias: string };
export type SyncResult = { data?: Catalogs; linked: boolean };

function parsePairing(value: unknown): value is Pairing {
  return !!value && typeof value === "object" && "token" in value && "alias" in value
    && typeof value.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(value.token)
    && typeof value.alias === "string" && /^TEC-[0-9]{2,8}$/.test(value.alias);
}

export async function getPairing(): Promise<Pairing | null> {
  const saved = await SecureStore.getItemAsync(key);
  if (!saved) return null;
  const candidate: unknown = JSON.parse(saved);
  return parsePairing(candidate) ? candidate : null;
}

async function api(path: string, options: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    return await fetch(`${url}/api/v1${path}`, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function pair(code: string): Promise<Pairing> {
  if (!hasServer) throw new Error("Este APK no tiene un servidor configurado.");
  if (!/^[A-Za-z0-9_-]{24}$/.test(code)) throw new Error("Revisa el código de activación.");
  const expected_alias = await SecureStore.getItemAsync(aliasKey);
  const response = await api("/pair", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, expected_alias }),
  });
  if (response.status === 400) throw new Error("Código inválido, vencido, utilizado o de otro técnico.");
  if (!response.ok) throw new Error("No se pudo vincular el dispositivo.");
  const data: unknown = await response.json();
  if (!parsePairing(data)) throw new Error("Respuesta de vinculación no válida.");
  await SecureStore.setItemAsync(aliasKey, data.alias);
  await SecureStore.setItemAsync(key, JSON.stringify(data));
  return data;
}

function options(data: unknown): data is Option[] {
  return Array.isArray(data) && data.every(item => typeof item?.id === "string" && typeof item?.name === "string");
}

function parseCatalogs(data: unknown): Catalogs {
  if (data && typeof data === "object" && "departments" in data && "contractors" in data
    && options(data.departments) && options(data.contractors)) {
    return { departments: data.departments, contractors: data.contractors };
  }
  throw new Error("Catálogos no válidos.");
}

// Construct the wire payload explicitly. No report text, author, phone, file or image can enter it.
function wireEvent(event: AuditEvent): AuditEvent {
  const base = { id: event.id, occurred_at: event.occurred_at, app_version: event.app_version };
  return event.kind === "app_error"
    ? { ...base, kind: event.kind, error_code: event.error_code }
    : {
        ...base, kind: event.kind, report_id: event.report_id, revision: event.revision,
        photo_count: event.photo_count, department_id: event.department_id, contractor_id: event.contractor_id,
      };
}

async function removeRevoked(pairing: Pairing) {
  if ((await getPairing())?.token === pairing.token) await SecureStore.deleteItemAsync(key);
  return { linked: Boolean(await getPairing()) };
}

async function performSync(): Promise<SyncResult> {
  const pairing = await getPairing();
  if (!hasServer || !pairing) return { linked: Boolean(pairing) };
  const headers = { Authorization: `Bearer ${pairing.token}` };
  let data: Catalogs | undefined;
  try {
    const cache = await getCatalogs();
    const response = await api("/catalogs", {
      headers: cache.etag ? { ...headers, "If-None-Match": cache.etag } : headers,
    });
    if (response.status === 401) return removeRevoked(pairing);
    if (response.status === 304) data = cache.data;
    else if (response.ok) {
      const updated = parseCatalogs(await response.json());
      await putCatalogs(updated, response.headers.get("ETag"));
      data = updated;
    } else throw new Error("Catálogos no disponibles.");
  } catch {
    await recordError("CATALOG_SYNC_FAILED");
  }

  try {
    for (let batch = 0; batch < 4; batch++) {
      const events = await pendingEvents();
      if (!events.length) break;
      const response = await api("/events", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ events: events.map(wireEvent) }),
      });
      if (response.status === 401) return removeRevoked(pairing);
      if (!response.ok) throw new Error("Registro no disponible.");
      const raw: unknown = await response.json();
      if (!raw || typeof raw !== "object" || !("accepted" in raw) || !Array.isArray(raw.accepted)) {
        throw new Error("Confirmación inválida.");
      }
      const accepted = events.filter(event => (raw.accepted as unknown[]).includes(event.id)).map(event => event.id);
      if (!accepted.length) throw new Error("Sin eventos confirmados.");
      await acknowledgeEvents(accepted);
    }
  } catch {
    await recordError("AUDIT_SYNC_FAILED");
  }
  return { data, linked: true };
}

let inFlight: Promise<SyncResult> | undefined;
export function sync() {
  inFlight ??= performSync().finally(() => { inFlight = undefined; });
  return inFlight;
}
