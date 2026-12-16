import { randomUUID } from "expo-crypto";
import appConfig from "../app.json";
import type { Choice, PenaltyChoice } from "./catalogs";
export { emptyCatalogs } from "./catalogs";
export type { Catalogs, Choice, Option, PenaltyChoice } from "./catalogs";

export const appVersion = appConfig.expo.version;
export const appName = appConfig.expo.name;
export const maxPhotos = 12;
export const now = () => Math.floor(Date.now() / 1000);
export const newId = () => randomUUID();

export type Profile = { name: string; phone: string };
export type Photo = { id: string; file: string; title: string; description: string; width: number; height: number };
export type Draft = {
  id: string;
  title: string;
  department: Choice;
  contractor: Choice;
  description: string;
  generalObservations?: string;
  author: string;
  date: string;
  photos: Photo[];
  // Optional fields are left absent in older snapshots to avoid creating a revision on open.
  penalties?: PenaltyChoice[];
};
export type ReportRow = {
  draft: Draft;
  saved: SavedReport | null;
  hasChanges: boolean;
};
export type SavedReport = { revision: number; file: string; payload: string };
export type ErrorCode =
  | "PDF_GENERATION_FAILED" | "PDF_VIEW_FAILED" | "LOCAL_SAVE_FAILED"
  | "PHOTO_IMPORT_FAILED" | "CATALOG_SYNC_FAILED" | "AUDIT_SYNC_FAILED";
type EventBase = { id: string; occurred_at: number; app_version: string };
export type AuditEvent =
  | (EventBase & { kind: "app_error"; error_code: ErrorCode })
  | (EventBase & {
      kind: "report_saved"; report_id: string; revision: number; photo_count: number;
      department_id: string | null; contractor_id: string | null;
    });

export const eventBase = (): EventBase => ({ id: newId(), occurred_at: now(), app_version: appVersion });

export function createDraft(profile: Profile): Draft {
  const time = new Date();
  const date = [time.getFullYear(), time.getMonth() + 1, time.getDate()]
    .map(part => String(part).padStart(2, "0")).join("-");
  return {
    id: newId(), title: "", department: { id: null, name: "" },
    contractor: { id: null, name: "" }, description: "", author: profile.name, date, photos: [],
  };
}

export function formatDate(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

export function checkDetails(draft: Draft) {
  if (!draft.title.trim()) return "Escribe el título del informe.";
  if (!draft.department.name.trim()) return "Elige o escribe el departamento.";
  if (!draft.contractor.name.trim()) return "Elige o escribe la contrata.";
  if (!draft.description.trim()) return "Escribe una descripción general.";
  if (!draft.author.trim()) return "Escribe un nombre o alias en «Preparado por».";
  return null;
}

export function checkPhotos(draft: Draft) {
  if (!draft.photos.length) return "Añade al menos una foto.";
  if (draft.photos.some(photo => !photo.title.trim() || !photo.description.trim())) {
    return "Completa el título y la descripción de cada foto.";
  }
  return null;
}
