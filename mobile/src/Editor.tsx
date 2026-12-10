import { Camera } from "expo-camera";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, BackHandler, FlatList, Image, Keyboard, Pressable, ScrollView, Text, View,
} from "react-native";
import { Capture } from "./Capture";
import { Catalogs, Draft, Photo, ReportRow, SavedReport, checkDetails, checkPhotos, formatDate, maxPhotos } from "./model";
import { discardPreview, generatePdf, PdfPreview } from "./pdf";
import { copyImage, selectGallery, type PhotoSource } from "./photos";
import { photoFile, putDraft, recordError, reportFile, saveReport } from "./store";
import { Button, CatalogField, Dialog, Field, Header, styles } from "./ui";

const labels = ["Datos", "Fotos", "Resultado"] as const;

export function Editor({ row, catalogs, close, onSaved, resumed }: {
  row: ReportRow; catalogs: Catalogs; close(): void; onSaved(): void; resumed?: { failed: boolean };
}) {
  const [draft, setDraft] = useState(row.draft);
  const [saved, setSaved] = useState<SavedReport | null>(row.saved);
  const [step, setStep] = useState(resumed ? 1 : row.saved && !row.hasChanges ? 2 : 0);
  const [message, setMessage] = useState(resumed?.failed ? "No se pudieron recuperar algunas fotos." : "");
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState<Photo | null>(null);
  const [preview, setPreview] = useState<{ uri: string; payload: string } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [retry, setRetry] = useState(0);
  const payload = JSON.stringify(draft);
  const storedUri = saved && saved.payload === payload && reportFile(saved.file).exists
    ? reportFile(saved.file).uri : null;
  const currentPreview = preview?.payload === payload ? preview.uri : null;

  function update(updated: Draft) {
    setDraft(updated);
    setMessage("");
    putDraft(updated).then(() => setStorageError(false)).catch(() => {
      setStorageError(true);
      void recordError("LOCAL_SAVE_FAILED");
    });
  }

  function go(next: number, validateData = false) {
    if (busyRef.current || next === step) return;
    Keyboard.dismiss();
    setPreview(null);
    const details = (validateData || next === 2) && checkDetails(draft);
    const photos = next === 2 && checkPhotos(draft);
    if (details || photos) {
      setStep(details ? 0 : 1);
      setMessage(details || photos || "");
    } else {
      setMessage("");
      setStep(next);
    }
  }

  function back() {
    if (busyRef.current) return;
    if (step > 0) go(step - 1);
    else close();
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      back();
      return true;
    });
    return () => subscription.remove();
  });

  useEffect(() => {
    if (step !== 2) return;
    setPreview(null);
    setPreparing(false);
    if (storedUri) return;
    let active = true;
    let file: string | undefined;
    setPreparing(true);
    generatePdf(draft).then(uri => {
      file = uri;
      if (active) setPreview({ uri, payload });
      else discardPreview(uri);
    }).catch(() => {
      if (!active) return;
      setMessage("No se pudo preparar el PDF. Vuelve a intentarlo.");
      void recordError("PDF_GENERATION_FAILED");
    }).finally(() => { if (active) setPreparing(false); });
    return () => {
      active = false;
      if (file) discardPreview(file);
    };
  }, [draft, payload, step, storedUri, retry]);

  const onViewError = useCallback(() => { void recordError("PDF_VIEW_FAILED"); }, []);

  async function openCamera() {
    if (busyRef.current || draft.photos.length >= maxPhotos) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      const permission = await Camera.requestCameraPermissionsAsync();
      if (permission.granted) setCameraOpen(true);
      else setMessage("Permite el acceso a la cámara en Ajustes de Android.");
    } catch {
      setMessage("No se pudo solicitar el acceso a la cámara.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function useCapture(source: PhotoSource) {
    try {
      const photo = await copyImage(source);
      const updated = { ...draft, photos: [...draft.photos, photo] };
      await putDraft(updated);
      setDraft(updated);
      setStorageError(false);
      setCameraOpen(false);
      setEditingPhoto(photo);
    } catch (error) {
      void recordError("PHOTO_IMPORT_FAILED");
      throw error;
    }
  }

  async function addGallery() {
    if (busyRef.current || draft.photos.length >= maxPhotos) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      const { updated, photos, failed } = await selectGallery(draft);
      if (photos.length) {
        setDraft(updated);
        setStorageError(false);
        if (photos.length === 1) setEditingPhoto(photos[0]);
      }
      if (failed) setMessage("No se pudieron añadir algunas fotos.");
    } catch {
      setMessage("No se pudo importar la foto de la galería.");
      void recordError("PHOTO_IMPORT_FAILED");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (!currentPreview || busyRef.current || checkDetails(draft) || checkPhotos(draft)) return;
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      setSaved(await saveReport(draft, currentPreview));
      setStorageError(false);
      setMessage("Informe guardado en este teléfono.");
      onSaved();
    } catch {
      setMessage("No se pudo guardar el PDF. Revisa el espacio disponible y vuelve a intentarlo.");
      void recordError("LOCAL_SAVE_FAILED");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function share() {
    if (!storedUri) return;
    try {
      if (!await isAvailableAsync()) throw new Error();
      await shareAsync(storedUri, { mimeType: "application/pdf", dialogTitle: "Compartir informe" });
    } catch { setMessage("No hay una aplicación disponible para compartir el PDF."); }
  }

  const pdfUri = storedUri ?? currentPreview;
  return <>
    <Header onBack={back} />
    <View style={{ flex: 1 }}>
      {step === 0 && <ScrollView key={draft.id} keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { gap: 14 }]}>
        <Text style={styles.heading} accessibilityRole="header">Datos</Text>
        {message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text> : null}
        <Field label="Título" value={draft.title} maxLength={120} onChangeText={title => update({ ...draft, title })} />
        <CatalogField label="Departamento" value={draft.department} items={catalogs.departments}
          onChange={department => update({ ...draft, department })} />
        <CatalogField label="Contrata" value={draft.contractor} items={catalogs.contractors}
          onChange={contractor => update({ ...draft, contractor })} />
        <Field label="Descripción" value={draft.description} maxLength={1500} multiline
          onChangeText={description => update({ ...draft, description })} />
        <Text style={styles.muted}>Preparado por: {draft.author}</Text>
        <Text style={styles.muted}>Fecha: {formatDate(draft.date)}</Text>
      </ScrollView>}
      {step === 1 && <>
        <View style={styles.section}>
          <Text style={styles.heading} accessibilityRole="header">Fotos</Text>
          <View style={[styles.row, { flexWrap: "wrap" }]}>
            <Button label="Tomar foto" onPress={() => void openCamera()} disabled={busy || draft.photos.length >= maxPhotos} />
            <Button label="Elegir fotos" onPress={() => void addGallery()} disabled={busy || draft.photos.length >= maxPhotos} />
          </View>
          {message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text> : null}
          {draft.photos.length === maxPhotos ? <Text style={styles.muted}>Máximo de {maxPhotos} fotos.</Text> : null}
        </View>
        <FlatList data={draft.photos} keyExtractor={photo => photo.id} style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16 }}
          ListEmptyComponent={<Text style={styles.muted}>No hay fotos.</Text>}
          renderItem={({ item, index }) => <View style={[styles.listRow, styles.row]}>
            <Pressable onPress={() => setEditingPhoto(item)} accessibilityRole="button"
              disabled={busy} accessibilityLabel={`Editar foto ${index + 1}`} style={[styles.row, { flex: 1 }]}>
              <Image source={{ uri: photoFile(item.file).uri }} accessibilityIgnoresInvertColors
                style={{ width: 48, height: 48, backgroundColor: "#eee" }} />
              <View style={{ flex: 1 }}>
                <Text style={styles.body} numberOfLines={1}>{item.title.trim() || `Foto ${index + 1}`}</Text>
                {item.description ? <Text style={styles.muted} numberOfLines={1}>{item.description}</Text> : null}
              </View>
            </Pressable>
            <Button label="Quitar" disabled={busy}
              onPress={() => update({ ...draft, photos: draft.photos.filter(photo => photo.id !== item.id) })} />
          </View>} />
      </>}
      {step === 2 && <View style={[styles.section, { flex: 1 }]}>
        <Text style={styles.heading} accessibilityRole="header">Resultado</Text>
        {message ? <Text accessibilityLiveRegion="polite" style={styles.muted}>{message}</Text> : null}
        <View style={[styles.row, { flexWrap: "wrap" }]}>
          {storedUri ? <Button label="Compartir PDF" onPress={() => void share()} />
            : <Button label="Guardar informe" primary disabled={busy || !currentPreview} onPress={() => void save()} />}
          {!preparing && !pdfUri ? <Button label="Reintentar" onPress={() => { setMessage(""); setRetry(value => value + 1); }} /> : null}
        </View>
        {preparing ? <ActivityIndicator accessibilityLabel="Preparando PDF" color="#444" /> : null}
        {pdfUri ? <PdfPreview key={pdfUri} uri={pdfUri} onError={onViewError} /> : null}
      </View>}
    </View>
    {storageError ? <Text style={[styles.error, { paddingHorizontal: 16 }]}>No se pudo guardar el borrador.</Text> : null}
    {step < 2 && <View style={styles.footer}>
      <Button label="Siguiente" primary large disabled={busy} onPress={() => go(step + 1, step === 0)} />
    </View>}
    <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Etapas del informe">
      {labels.map((label, index) => <Pressable key={label} accessibilityRole="tab" disabled={busy}
        accessibilityState={{ selected: step === index, disabled: busy }}
        onPress={() => go(index)} style={[styles.tab, step === index && styles.activeTab]}>
        <Text style={step === index ? styles.body : styles.muted}>{label}</Text>
      </Pressable>)}
    </View>
    {cameraOpen && <Capture onClose={() => setCameraOpen(false)} onUse={useCapture} />}
    {!cameraOpen && editingPhoto && <Dialog onClose={() => setEditingPhoto(null)}>
      <Text style={styles.heading}>Datos de la foto</Text>
      <Image source={{ uri: photoFile(editingPhoto.file).uri }} resizeMode="contain"
        style={{ height: 100, backgroundColor: "#f3f3f3" }} />
      <Field label="Título de la foto" value={editingPhoto.title} maxLength={100}
        onChangeText={title => setEditingPhoto({ ...editingPhoto, title })} />
      <Field label="Descripción de la foto" value={editingPhoto.description} maxLength={500} multiline
        onChangeText={description => setEditingPhoto({ ...editingPhoto, description })} />
      <View style={styles.row}>
        <Button label="Cancelar" onPress={() => setEditingPhoto(null)} />
        <Button label="Guardar foto" primary onPress={() => {
          update({ ...draft, photos: draft.photos.map(photo => photo.id === editingPhoto.id ? editingPhoto : photo) });
          setEditingPhoto(null);
        }} />
      </View>
    </Dialog>}
  </>;
}
