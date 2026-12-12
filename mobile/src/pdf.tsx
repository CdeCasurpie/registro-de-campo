import { requireOptionalNativeModule } from "expo";
import { EncodingType, File, Paths } from "expo-file-system";
import { printToFileAsync } from "expo-print";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Image, Text, useWindowDimensions, View } from "react-native";
import { withDeadline } from "./deadline";
import { Draft, formatDate, newId } from "./model";
import { addReportMetadata } from "./pdf-metadata";
import { photoFile } from "./store";
import { Button, styles } from "./ui";

const escape = (text: string) => text.replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char] ?? char));

const generationTimeout = 40_000;
const attributionTimeout = 6_000;
const previewTimeout = 12_000;

async function printDraft(draft: Draft) {
  const evidence: string[] = [];
  for (const [index, photo] of draft.photos.entries()) {
    const data = await photoFile(photo.file).base64();
    evidence.push(`<div class="photo">
      <h3>${index + 1}. ${escape(photo.title.trim())}</h3>
      <img src="data:image/jpeg;base64,${data}" alt="">
      <p>${escape(photo.description.trim())}</p>
    </div>`);
  }
  const details = [
    ["Título", draft.title.trim()], ["Fecha", formatDate(draft.date)],
    ["Departamento", draft.department.name.trim()], ["Contrata", draft.contractor.name.trim()],
    ["Preparado por", draft.author],
  ].map(([label, value]) => `<tr><th>${label}</th><td>${escape(value)}</td></tr>`).join("");
  const penalties = (draft.penalties ?? []).map(item =>
    `<li><strong>${escape(item.code)}</strong> · ${escape(item.description)}</li>`).join("");

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 15mm; }
    body { margin: 0; color: #222; font: 11pt sans-serif; overflow-wrap: anywhere; }
    h1 { font-size: 19pt; }
    h2 { font-size: 14pt; break-after: avoid; }
    h3 { font-size: 11pt; margin: 0 0 8px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 7px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
    th { width: 30%; }
    p { white-space: pre-wrap; }
    .photo { break-inside: avoid; page-break-inside: avoid; margin-bottom: 14pt; }
    img { display: block; max-width: 100%; max-height: 290pt; }
  </style></head><body>
    <h1>Informe de inspección técnica</h1>
    <table>${details}</table>
  <h2>Descripción general</h2><p>${escape(draft.description.trim())}</p>
    ${penalties ? `<h2>Penalidades</h2><ul>${penalties}</ul>` : ""}
    <h2>Evidencia fotográfica</h2>${evidence.join("")}
  </body></html>`;
  const result = await printToFileAsync({ html, width: 595, height: 842 });
  return result.uri;
}

export function generatePdf(draft: Draft) {
  return withDeadline(printDraft(draft), generationTimeout, discardPreview);
}

export async function preparePdfForSave(previewUri: string, draft: Draft) {
  // The original preview is usable even if the optional metadata cannot be written.
  const copy = new File(Paths.cache, `credited-${newId()}.pdf`);
  try {
    const metadata = new File(previewUri).base64().then(base64 =>
      addReportMetadata(base64, draft.title.trim(), draft.author));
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

type PageImage = { base64: string; ratio: number };
const renderer = requireOptionalNativeModule<{
  pageCount(uri: string): Promise<number>;
  renderPage(uri: string, index: number, requestedWidth: number): Promise<PageImage>;
}>("LocalPdf");

function PdfPage({ uri, index, width, onError }: {
  uri: string; index: number; width: number; onError(): void;
}) {
  const [image, setImage] = useState<PageImage | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setImage(null);
    setFailed(false);
    if (!renderer) return;
    withDeadline(renderer.renderPage(uri, index, width), previewTimeout).then(result => {
      if (active) setImage(result);
    }).catch(() => {
      if (!active) return;
      setFailed(true);
      onError();
    });
    return () => { active = false; };
  }, [uri, index, width, onError, retry]);

  if (image) {
    return <Image source={{ uri: `data:image/jpeg;base64,${image.base64}` }}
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

  if (!renderer) return <Text>El visor nativo requiere el APK de AutoInspect.</Text>;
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
