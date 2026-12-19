import { requireOptionalNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { newId } from "./model";
import { normalizePdfFilename } from "./pdf-filename";

const exportRoot = () => new Directory(Paths.cache, "report-exports");
const retentionMs = 24 * 60 * 60 * 1000;
type EmailComposeResult = "OPENED" | "CANCELLED" | "UNAVAILABLE";
const mail = requireOptionalNativeModule<{
  composeEmail(uri: string, recipients: string[], subject: string, body: string): Promise<EmailComposeResult>;
}>("LocalPdf");

export class EmailUnavailable extends Error {}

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
  return withExportCopy(sourceUri, filename, async uri => {
    await shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "Compartir informe" });
    return true;
  });
}

export async function emailNamedPdf(sourceUri: string, filename: string, recipients: string[],
  message: { subject: string; body: string }) {
  if (!mail?.composeEmail) throw new EmailUnavailable();
  return withExportCopy(sourceUri, filename, async uri => {
    const result = await mail.composeEmail(uri, recipients, message.subject, message.body);
    if (result === "CANCELLED") return false;
    if (result !== "OPENED") throw new EmailUnavailable();
    return true;
  });
}

async function withExportCopy(sourceUri: string, filename: string, share: (uri: string) => Promise<boolean>) {
  cleanExportCopies();
  const dir = new Directory(exportRoot(), `${Date.now()}-${newId()}`);
  dir.create({ intermediates: true });
  let opened = false;
  try {
    const copy = new File(dir, normalizePdfFilename(filename));
    await new File(sourceUri).copy(copy);
    // Receiving apps can read the document after the share sheet or email composer opens.
    opened = await share(copy.uri);
    return opened;
  } finally {
    if (!opened) {
      try { if (dir.exists) dir.delete(); } catch { /* Retried at cleanup. */ }
    }
  }
}
