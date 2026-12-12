import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { newId } from "./model";
import { normalizePdfFilename } from "./pdf-filename";

const exportRoot = () => new Directory(Paths.cache, "report-exports");
const retentionMs = 24 * 60 * 60 * 1000;

export function cleanExportCopies() {
  try {
    const root = exportRoot();
    if (!root.exists) return;
    for (const entry of root.list()) {
      const created = Number(entry.name.split("-", 1)[0]);
      if (entry instanceof Directory && created > 0 && Date.now() - created > retentionMs) entry.delete();
    }
  } catch { /* Cached export copies can also be cleared by Android. */ }
}

export async function shareNamedPdf(sourceUri: string, filename: string) {
  if (!await isAvailableAsync()) throw new Error("No se puede compartir.");
  cleanExportCopies();
  const dir = new Directory(exportRoot(), `${Date.now()}-${newId()}`);
  dir.create({ intermediates: true });
  try {
    const copy = new File(dir, normalizePdfFilename(filename));
    await new File(sourceUri).copy(copy);
    await shareAsync(copy.uri, { mimeType: "application/pdf", dialogTitle: "Compartir informe" });
    // Receiving apps can read the URI after the Android share sheet closes.
  } catch (error) {
    try { if (dir.exists) dir.delete(); } catch { /* Retried at cleanup. */ }
    throw error;
  }
}
