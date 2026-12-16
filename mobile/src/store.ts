import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import {
  AuditEvent, Catalogs, Draft, ErrorCode, Profile, ReportRow, SavedReport,
  emptyCatalogs, eventBase, newId, now,
} from "./model";

const photosDir = () => new Directory(Paths.document, "evidence");
const reportsDir = () => new Directory(Paths.document, "reports");
export const photoFile = (name: string) => new File(photosDir(), name);
export const reportFile = (name: string) => new File(reportsDir(), name);

let opening: Promise<SQLite.SQLiteDatabase> | undefined;
function database() {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync("autoinspect.db");
    await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    await db.withExclusiveTransactionAsync(async (tx) => {
      const version = await tx.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
      if (version?.user_version === 0) {
        await tx.execAsync(`
          CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
          CREATE TABLE drafts (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);
          CREATE TABLE reports (
            report_id TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL,
            file TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY(report_id, revision)
          );
          CREATE TABLE outbox (
            id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, occurred_at INTEGER NOT NULL, error_code TEXT
          );
          CREATE INDEX outbox_time ON outbox(occurred_at);
          PRAGMA user_version = 1;
        `);
      }
    });
    photosDir().create({ idempotent: true, intermediates: true });
    reportsDir().create({ idempotent: true, intermediates: true });
    return db;
  })().catch(error => { opening = undefined; throw error; });
  return opening;
}

let writeTail: Promise<unknown> = Promise.resolve();
function write<T>(fn: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  const next = writeTail.then(async () => fn(await database()));
  writeTail = next.catch(() => undefined);
  return next;
}

async function read<T>(fn: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  await writeTail;
  return fn(await database());
}

function readSetting<T>(key: string, fallback: T): Promise<T> {
  return read(async db => {
    const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
    return row ? JSON.parse(row.value) as T : fallback;
  });
}

function writeSetting(key: string, value: unknown) {
  return write(async db => {
    await db.runAsync("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", key, JSON.stringify(value));
  });
}

type CatalogCache = { data: Catalogs; etag: string | null };
export const getProfile = () => readSetting<Profile | null>("profile", null);
export const putProfile = (profile: Profile) => writeSetting("profile", profile);
export async function getCatalogs(): Promise<CatalogCache> {
  const { data, etag } = await readSetting<{ data: Partial<Catalogs>; etag: string | null }>(
    "catalogs", { data: emptyCatalogs, etag: null },
  );
  // Fetch the extended representation once instead of reusing the legacy ETag.
  const extended = Array.isArray(data.contractorEmails) && data.contractorLinks && data.penalties;
  return { data: { ...emptyCatalogs, ...data }, etag: extended ? etag : null };
}
export const putCatalogs = (data: Catalogs, etag: string | null) => writeSetting("catalogs", { data, etag });
export const getExportName = (id: string) => readSetting<string | null>(`export_name:${id}`, null);
export const putExportName = (id: string, name: string | null) => writeSetting(`export_name:${id}`, name);
export const getPickerTarget = () => readSetting<string | null>("picker_target", null);
export const setPickerTarget = (id: string | null) => writeSetting("picker_target", id);

export function finishPicker(draft: Draft | null) {
  return write(async db => {
    await db.withExclusiveTransactionAsync(async tx => {
      if (draft) {
        await tx.runAsync("INSERT OR REPLACE INTO drafts (id, payload, updated_at) VALUES (?, ?, ?)",
          draft.id, JSON.stringify(draft), Date.now());
      }
      await tx.runAsync("DELETE FROM settings WHERE key = 'picker_target'");
    });
  });
}

export const putDraft = (draft: Draft) => {
  const payload = JSON.stringify(draft);
  return write(async db => {
    await db.runAsync("INSERT OR REPLACE INTO drafts (id, payload, updated_at) VALUES (?, ?, ?)",
      draft.id, payload, Date.now());
  });
};

export function getReports(): Promise<ReportRow[]> {
  type Row = { draft_payload: string; saved_payload: string | null; revision: number | null; file: string | null };
  return read(async db => {
    const rows = await db.getAllAsync<Row>(`
      SELECT d.payload AS draft_payload, r.payload AS saved_payload, r.revision, r.file
      FROM drafts d LEFT JOIN reports r ON r.report_id = d.id AND r.revision = (
        SELECT MAX(revision) FROM reports WHERE report_id = d.id
      )
      ORDER BY d.updated_at DESC;
    `);
    return rows.map(row => ({
      draft: JSON.parse(row.draft_payload) as Draft,
      saved: row.saved_payload !== null && row.revision !== null && row.file !== null
        ? { file: row.file, payload: row.saved_payload, revision: row.revision } : null,
      hasChanges: row.draft_payload !== row.saved_payload,
    }));
  });
}

async function insertEvent(db: SQLite.SQLiteDatabase, event: AuditEvent) {
  await db.runAsync("INSERT INTO outbox (id, payload, occurred_at, error_code) VALUES (?, ?, ?, ?)",
    event.id, JSON.stringify(event), event.occurred_at, event.kind === "app_error" ? event.error_code : null);
}

export function recordError(errorCode: ErrorCode) {
  return write(async db => {
    const existing = await db.getFirstAsync(
      "SELECT id FROM outbox WHERE error_code = ? AND occurred_at >= ? LIMIT 1", errorCode, now() - 900,
    );
    if (!existing) await insertEvent(db, { ...eventBase(), kind: "app_error", error_code: errorCode });
  }).catch(() => undefined);
}

export function saveReport(draft: Draft, tempUri: string): Promise<SavedReport> {
  const payload = JSON.stringify(draft);
  return write(async db => {
    let copy: File | undefined;
    let saved!: SavedReport;
    try {
      await db.withExclusiveTransactionAsync(async tx => {
        const last = await tx.getFirstAsync<SavedReport>(
          "SELECT revision, file, payload FROM reports WHERE report_id = ? ORDER BY revision DESC LIMIT 1", draft.id,
        );
        if (last?.payload === payload && reportFile(last.file).exists) {
          saved = last;
          return;
        }
        const revision = (last?.revision ?? 0) + 1;
        const file = `${draft.id}-${revision}-${newId()}.pdf`;
        copy = reportFile(file);
        await new File(tempUri).copy(copy);
        await tx.runAsync(
          "INSERT INTO reports (report_id, revision, payload, file, saved_at) VALUES (?, ?, ?, ?, ?)",
          draft.id, revision, payload, file, now(),
        );
        await tx.runAsync("INSERT OR REPLACE INTO drafts (id, payload, updated_at) VALUES (?, ?, ?)",
          draft.id, payload, Date.now());
        await insertEvent(tx, {
          ...eventBase(), kind: "report_saved", report_id: draft.id, revision, photo_count: draft.photos.length,
          department_id: draft.department.id, contractor_id: draft.contractor.id,
        });
        saved = { revision, file, payload };
      });
    } catch (error) {
      if (copy?.exists) {
        try { copy.delete(); } catch { /* cleanup is retried on launch */ }
      }
      throw error;
    }
    return saved;
  });
}

export const pendingEvents = () => read(async db => {
  const rows = await db.getAllAsync<{ payload: string }>(
    "SELECT payload FROM outbox ORDER BY occurred_at, rowid LIMIT 25",
  );
  return rows.map(row => JSON.parse(row.payload) as AuditEvent);
});

export const acknowledgeEvents = (ids: string[]) => write(async db => {
  if (!ids.length) return;
  await db.runAsync(`DELETE FROM outbox WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
});

export function cleanOrphans() {
  return write(async db => {
    const data = await db.getAllAsync<{ payload: string; file: string | null }>(
      "SELECT payload, NULL AS file FROM drafts UNION ALL SELECT payload, file FROM reports",
    );
    const files = new Set<string>();
    for (const row of data) {
      if (row.file) files.add(row.file);
      for (const photo of (JSON.parse(row.payload) as Draft).photos) files.add(photo.file);
    }
    for (const item of [...photosDir().list(), ...reportsDir().list()]) {
      if (item instanceof File && !files.has(item.name)) item.delete();
    }
  });
}
