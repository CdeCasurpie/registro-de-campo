import { Camera } from "expo-camera";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, BackHandler, FlatList, Image, Keyboard, Pressable, ScrollView, Text, View,
} from "react-native";
import { Capture } from "./Capture";
import { contractorAfterDepartmentChange, contractorsForDepartment } from "./catalogs";
import { DeadlineExceeded } from "./deadline";
import { Catalogs, Choice, Draft, Photo, ReportRow, SavedReport, checkDetails, checkPhotos, formatDate, maxPhotos } from "./model";
import { Penalties } from "./Penalties";
import { discardPreview, generatePdf, PdfPreview, preparePdfForSave } from "./pdf";
import { shareNamedPdf } from "./pdf-export";
import { defaultPdfFilename, normalizePdfFilename } from "./pdf-filename";
import { copyImage, selectGallery, type PhotoSource } from "./photos";
import { getExportName, photoFile, putDraft, putExportName, recordError, reportFile, saveReport } from "./store";
import { Button, CatalogField, Dialog, Field, Header, styles } from "./ui";

const labels = ["Datos", "Fotos", "Resultado"] as const;

export function Editor({ row, catalogs, profileName, close, onSaved, resumed }: {
  row: ReportRow; catalogs: Catalogs; profileName: string; close(): void; onSaved(): void; resumed?: { failed: boolean };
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
  const [exportName, setExportName] = useState<string | null>(null);
  const [exportError, setExportError] = useState("");
  const defaultExportName = defaultPdfFilename(draft.contractor.name, draft.date, draft.title);
  const availableContractors = contractorsForDepartment(catalogs, draft.department.id);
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

  function updateDepartment(department: Choice) {
    const contractor = contractorAfterDepartmentChange(catalogs, draft.department, department, draft.contractor);
    update({ ...draft, department, contractor });
    if (contractor !== draft.contractor) setMessage("La contrata anterior no corresponde. Elige o escribe otra.");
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
    const generation = new AbortController();
    setPreparing(true);
    generatePdf(draft, generation.signal).then(uri => {
      file = uri;
      if (active) setPreview({ uri, payload });
      else discardPreview(uri);
    }).catch(error => {
      if (!active) return;
      if (error instanceof DeadlineExceeded) setMessage("El PDF tardó demasiado. Tu borrador sigue guardado. Vuelve a intentarlo.");
      else if (error && typeof error === "object" && "code" in error && error.code === "ERR_REPORT_PHOTO") {
        setMessage("No se pudo leer una de las fotos. Vuelve a añadirla desde Fotos.");
      } else setMessage("No se pudo preparar el PDF. Tu borrador sigue guardado. Vuelve a intentarlo.");
      void recordError("PDF_GENERATION_FAILED");
    }).finally(() => { if (active) setPreparing(false); });
    return () => {
      active = false;
      generation.abort();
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
    setMessage("Guardando informe…");
    let savedUri = currentPreview;
    try {
      const prepared = await preparePdfForSave(currentPreview, draft);
      savedUri = prepared.uri;
      setSaved(await saveReport(draft, savedUri));
      setStorageError(false);
      setMessage(prepared.credited ? "Informe guardado en este teléfono." : "Informe guardado sin el crédito de la app.");
      onSaved();
    } catch {
      setMessage("No se pudo guardar el PDF. Revisa el espacio disponible y vuelve a intentarlo.");
      void recordError("LOCAL_SAVE_FAILED");
    } finally {
      if (savedUri !== currentPreview) discardPreview(savedUri);
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function openExport() {
    if (!storedUri || busyRef.current) return;
    setExportError("");
    setExportName(await getExportName(draft.id).catch(() => null) ?? defaultExportName);
  }

  async function share() {
    if (!storedUri || exportName === null || busyRef.current) return;
    const filename = normalizePdfFilename(exportName, defaultExportName);
    busyRef.current = true;
    setBusy(true);
    setExportError("");
    try {
      await shareNamedPdf(storedUri, filename);
      await putExportName(draft.id, filename === defaultExportName ? null : filename).catch(() => undefined);
      setExportName(null);
    } catch {
      setExportError("No se pudo compartir el PDF. Vuelve a intentarlo.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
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
          onChange={updateDepartment} />
        <CatalogField label="Contrata" value={draft.contractor} items={availableContractors}
          onChange={contractor => update({ ...draft, contractor })} />
        {!availableContractors.length && <Text style={styles.muted}>
          {draft.department.id ? "No hay contratas disponibles para este departamento. Puedes escribir una."
            : "Elige un departamento de la lista para ver sus contratas, o escribe la contrata."}
        </Text>}
        <Field label="Descripción" value={draft.description} maxLength={1500} multiline
          onChangeText={description => update({ ...draft, description })} />
        <Penalties items={catalogs.penalties} selected={draft.penalties ?? []}
          onChange={penalties => {
            if (penalties.length) update({ ...draft, penalties });
            else {
              const { penalties: _removed, ...withoutPenalties } = draft;
              update(withoutPenalties);
            }
          }} />
        <Field label="Preparado por" value={draft.author} maxLength={100} autoCapitalize="words"
          onChangeText={author => update({ ...draft, author })} />
        <Text style={styles.muted}>Este nombre o alias aparecerá en el PDF de este informe.</Text>
        {draft.author.trim() !== profileName && <Button label="Usar el nombre de mi perfil"
          onPress={() => update({ ...draft, author: profileName })} />}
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
        <Text style={styles.muted}>Nombre visible en el PDF: {draft.author.trim()}</Text>
        {message ? <Text accessibilityLiveRegion="polite" style={styles.muted}>{message}</Text> : null}
        <View style={[styles.row, { flexWrap: "wrap" }]}>
          {storedUri ? <Button label="Compartir PDF" onPress={() => void openExport()} />
            : <Button label="Guardar informe" primary disabled={busy || !currentPreview} onPress={() => void save()} />}
          <Button label="Editar autor en Datos" disabled={busy} onPress={() => go(0)} />
          {!preparing && !pdfUri ? <Button label="Reintentar" onPress={() => { setMessage(""); setRetry(value => value + 1); }} /> : null}
        </View>
        {preparing ? <View style={styles.row}>
          <ActivityIndicator color="#444" />
          <Text style={styles.muted}>Preparando PDF…</Text>
        </View> : null}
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
    {exportName !== null && <Dialog onClose={() => { if (!busyRef.current) setExportName(null); }}>
      <Text accessibilityRole="header" style={styles.heading}>Compartir PDF</Text>
      <Field label="Nombre del PDF" value={exportName} onChangeText={setExportName}
        autoCorrect={false} maxLength={240} editable={!busy} />
      {exportName !== defaultExportName && <Button label="Usar nombre original" disabled={busy}
        onPress={() => setExportName(defaultExportName)} />}
      {exportError ? <Text style={styles.error} accessibilityLiveRegion="polite">{exportError}</Text> : null}
      <View style={[styles.row, { flexWrap: "wrap" }]}>
        <Button label="Cancelar" disabled={busy} onPress={() => setExportName(null)} />
        <Button label="Compartir" primary disabled={busy || !exportName.trim()} onPress={() => void share()} />
      </View>
    </Dialog>}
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
