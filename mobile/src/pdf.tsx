import { requireOptionalNativeModule } from "expo";
import { EncodingType, File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Image, Text, useWindowDimensions, View } from "react-native";
import { withDeadline } from "./deadline";
import { appName, Draft, formatDate, newId } from "./model";
import { addReportMetadata } from "./pdf-metadata";
import { reportPdfInput } from "./report-pdf-input";
import { photoFile } from "./store";
import { Button, styles } from "./ui";

const generationTimeout = 30_000;
const attributionTimeout = 6_000;
const previewTimeout = 12_000;

type PageImage = { uri: string; ratio: number };
const renderer = requireOptionalNativeModule<{
  generateReport(jobId: string, payload: string): Promise<string>;
  cancelReport(jobId: string): void;
  pageCount(uri: string): Promise<number>;
  renderPage(uri: string, index: number, requestedWidth: number): Promise<PageImage>;
}>("LocalPdf");

export async function generatePdf(draft: Draft, signal: AbortSignal) {
  if (!renderer) throw new Error(`El generador requiere el APK de ${appName}.`);
  if (signal.aborted) throw new Error("Generación cancelada.");
  const jobId = newId();
  const payload = reportPdfInput(draft, formatDate(draft.date), file => photoFile(file).uri);
  const cancel = () => {
    try { renderer.cancelReport(jobId); } catch { /* Native work may have already finished. */ }
  };
  signal.addEventListener("abort", cancel);
  try {
    const task = renderer.generateReport(jobId, JSON.stringify(payload));
    return await withDeadline(task, generationTimeout, discardPreview);
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function preparePdfForSave(previewUri: string, draft: Draft) {
  // The original preview is usable even if the optional metadata cannot be written.
  const copy = new File(Paths.cache, `credited-${newId()}.pdf`);
  try {
    const metadata = new File(previewUri).base64().then(base64 =>
      addReportMetadata(base64, draft.title.trim(), draft.author.trim()));
    const updated = await withDeadline(metadata, attributionTimeout);
    copy.create();
    copy.write(updated, { encoding: EncodingType.Base64 });
    return { uri: copy.uri, credited: true };
  } catch {
    discardPreview(copy.uri);
    return { uri: previewUri, credited: false };
  }
}

export function discardPreview(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* cache files can be reclaimed by Android */ }
}

function PdfPage({ uri, index, width, onError }: {
  uri: string; index: number; width: number; onError(): void;
}) {
  const [image, setImage] = useState<PageImage | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let cached: string | undefined;
    setImage(null);
    setFailed(false);
    if (!renderer) return;
    withDeadline(renderer.renderPage(uri, index, width), previewTimeout, result => discardPreview(result.uri)).then(result => {
      if (active) {
        cached = result.uri;
        setImage(result);
      } else discardPreview(result.uri);
    }).catch(() => {
      if (!active) return;
      setFailed(true);
      onError();
    });
    return () => {
      active = false;
      if (cached) discardPreview(cached);
    };
  }, [uri, index, width, onError, retry]);

  if (image && !failed) {
    return <Image source={{ uri: image.uri }}
      onError={() => { setFailed(true); onError(); }}
      style={{ width: "100%", aspectRatio: image.ratio, backgroundColor: "#fff" }}
      accessibilityLabel={`Página ${index + 1}`} />;
  }
  return <View style={{ aspectRatio: 0.71, alignItems: "center", justifyContent: "center" }}>
    {failed ? <>
      <Text style={styles.muted}>No se pudo mostrar la página {index + 1}.</Text>
      <Button label="Reintentar vista" onPress={() => setRetry(value => value + 1)} />
    </> : <ActivityIndicator accessibilityLabel={`Cargando página ${index + 1}`} color="#444" />}
  </View>;
}

export function PdfPreview({ uri, onError }: { uri: string; onError(): void }) {
  const { width, scale } = useWindowDimensions();
  const renderWidth = Math.round(Math.min(560, Math.max(260, width - 32)) * Math.min(scale, 2));
  const [count, setCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setCount(null);
    setFailed(false);
    if (!renderer) return;
    withDeadline(renderer.pageCount(uri), previewTimeout).then(total => { if (active) setCount(total); }).catch(() => {
      if (!active) return;
      setFailed(true);
      onError();
    });
    return () => { active = false; };
  }, [uri, onError, retry]);

  if (!renderer) return <Text>El visor nativo requiere el APK de {appName}.</Text>;
  if (failed || count === 0) return <View style={{ gap: 8 }}>
    <Text style={styles.muted}>No se pudo mostrar el PDF. Puedes guardar o compartir el archivo.</Text>
    <Button label="Reintentar vista" onPress={() => setRetry(value => value + 1)} />
  </View>;
  if (count === null) return <ActivityIndicator accessibilityLabel="Cargando vista del PDF" color="#444" />;
  return <FlatList style={{ flex: 1 }} data={Array.from({ length: count }, (_, i) => i)}
    initialNumToRender={1} maxToRenderPerBatch={1} windowSize={3}
    keyExtractor={index => `${uri}:${index}`}
    renderItem={({ item }) => (
      <View style={{ borderWidth: 1, borderColor: "#ccc", marginBottom: 8 }}>
        <PdfPage uri={uri} index={item} width={renderWidth} onError={onError} />
      </View>
    )}
  />;
}
