import * as Network from "expo-network";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator, AppState, FlatList, Pressable, ScrollView, StatusBar, Text, View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Editor } from "./src/Editor";
import { Catalogs, Profile, ReportRow, createDraft, emptyCatalogs, formatDate } from "./src/model";
import { recoverPhotos } from "./src/photos";
import { cleanExportCopies } from "./src/pdf-export";
import { cleanOrphans, getCatalogs, getProfile, getReports, putDraft, putProfile, recordError } from "./src/store";
import { getPairing, hasServer, pair, sync } from "./src/sync";
import { Button, Dialog, Field, Header, styles } from "./src/ui";

function ProfileForm({ current, done, cancel }: {
  current?: Profile; done(profile: Profile): void; cancel?(): void;
}) {
  const [name, setName] = useState(current?.name ?? "");
  const [phone, setPhone] = useState(current?.phone ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    const profile = { name: name.trim(), phone: phone.trim() };
    const digits = profile.phone.replace(/\D/g, "");
    if (!profile.name || !/^[+0-9 ()-]+$/.test(profile.phone) || digits.length < 7 || digits.length > 15) {
      setError("Escribe un nombre o alias y un número de celular válido.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await putProfile(profile);
      done(profile);
    } catch {
      setError("No se pudo guardar tu perfil en el teléfono.");
    } finally { setBusy(false); }
  }

  const form =
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { gap: 14 }]}>
      <Text accessibilityRole="header" style={styles.heading}>{current ? "Mi perfil" : "Configura tu perfil"}</Text>
      <Field label="Nombre o alias" value={name} onChangeText={setName} maxLength={100}
        autoCapitalize="words" editable={!busy} />
      <Text style={styles.muted}>Este nombre aparecerá como «Preparado por» en los informes nuevos. Puedes usar un alias o cambiarlo en cada informe.</Text>
      <Field label="Número de celular" value={phone} onChangeText={setPhone} maxLength={22}
        keyboardType="phone-pad" editable={!busy} />
      <Text style={styles.muted}>El celular se queda en este teléfono y no aparece en el PDF.</Text>
      {current && <Text style={styles.muted}>Los borradores y PDF existentes conservan el nombre que tenían.</Text>}
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <Button label={current ? "Guardar perfil" : "Entrar"} primary large onPress={() => void submit()} disabled={busy} />
      {cancel && <Button label="Cancelar" onPress={cancel} disabled={busy} />}
    </ScrollView>;
  return cancel ? <Dialog onClose={() => { if (!busy) cancel(); }}>{form}</Dialog> : <><Header />{form}</>;
}

function LinkDevice({ dismiss, linked }: { dismiss(): void; linked(): void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await pair(code.trim());
      linked();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "";
      setError(/^(Revisa|Código|Este APK|Demasiados)/.test(message) ? message : "No se pudo vincular. Revisa tu conexión.");
    } finally { setBusy(false); }
  }

  return <Dialog onClose={() => { if (!busy) dismiss(); }}>
    <Text style={styles.heading}>Vincular dispositivo</Text>
    <Field label="Código de activación" value={code} onChangeText={setCode} maxLength={24}
      placeholder="Código de 6 dígitos" autoCapitalize="none" autoCorrect={false} />
    <Text style={styles.muted}>Pide el código al administrador. Puedes seguir trabajando sin vincularte.</Text>
    {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
    <Button label="Vincular" onPress={() => void submit()} primary disabled={busy || !code.trim()} />
    <Button label="Cancelar" onPress={dismiss} disabled={busy} />
  </Dialog>;
}

function Application() {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [catalogs, setCatalogs] = useState<Catalogs>(emptyCatalogs);
  const [editing, setEditing] = useState<ReportRow | null>(null);
  const [resumed, setResumed] = useState<{ failed: boolean }>();
  const [linking, setLinking] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [linked, setLinked] = useState(false);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  const start = useCallback(async () => {
    setError("");
    try {
      const user = await getProfile();
      const recovery = await recoverPhotos().catch(async () => {
        await recordError("PHOTO_IMPORT_FAILED");
        return null;
      });
      await cleanOrphans().catch(() => undefined);
      cleanExportCopies();
      const [reports, cache, pairing] = await Promise.all([
        getReports(), getCatalogs(), getPairing().catch(() => null),
      ]);
      setProfile(user);
      setRows(reports);
      setCatalogs(cache.data);
      const target = user && recovery && reports.find(report => report.draft.id === recovery.id);
      if (target && recovery) {
        setEditing(target);
        setResumed({ failed: recovery.failed });
      }
      setLinked(Boolean(pairing));
      setReady(true);
    } catch {
      setError("No se pudo abrir el almacenamiento del teléfono.");
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!hasServer || AppState.currentState === "background") return;
    try {
      const network = await Network.getNetworkStateAsync();
      if (network.isConnected === false || network.isInternetReachable === false) return;
      const result = await sync();
      if (result.data) setCatalogs(result.data);
      setLinked(result.linked);
    } catch { /* allow offline use even when the platform network/credential service is unavailable */ }
  }, []);

  useEffect(() => { void start(); }, [start]);
  useEffect(() => {
    if (!ready || !profile || !hasServer) return;
    void refresh();
    const appState = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    const network = Network.addNetworkStateListener(state => { if (state.isConnected) void refresh(); });
    const interval = setInterval(() => { if (AppState.currentState === "active") void refresh(); }, 60_000);
    return () => { appState.remove(); network.remove(); clearInterval(interval); };
  }, [ready, profile, refresh]);

  async function newReport() {
    if (!profile || creating) return;
    setCreating(true);
    setError("");
    try {
      const draft = createDraft(profile);
      await putDraft(draft);
      setEditing({ draft, saved: null, hasChanges: true });
    } catch {
      setError("No se pudo crear el informe en el teléfono.");
      void recordError("LOCAL_SAVE_FAILED");
    } finally { setCreating(false); }
  }

  function closeEditor() {
    setEditing(null);
    setResumed(undefined);
    setError("");
    getReports().then(setRows).catch(() => setError("No se pudo actualizar la lista de informes."));
    void refresh();
  }

  if (!ready) return <>
    <Header />
    <View style={[styles.content, { gap: 12 }]}>
      {error ? <><Text style={styles.error}>{error}</Text><Button label="Reintentar" onPress={() => void start()} /></>
        : <ActivityIndicator accessibilityLabel="Cargando informes" color="#444" />}
    </View>
  </>;
  if (!profile) return <ProfileForm done={setProfile} />;
  if (editing) return <Editor key={editing.draft.id} row={editing} catalogs={catalogs}
    linked={linked} profileName={profile.name} close={closeEditor} onSaved={() => void refresh()} resumed={resumed} />;

  return <>
    <Header />
    <View style={styles.section}>
      <View style={[styles.row, { justifyContent: "space-between", flexWrap: "wrap" }]}>
        <Text accessibilityRole="header" style={styles.heading}>Informes</Text>
        <Button label="Mi perfil" onPress={() => setEditingProfile(true)} disabled={creating} />
      </View>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
    <FlatList style={{ flex: 1 }} data={rows} keyExtractor={row => row.draft.id}
      contentContainerStyle={{ paddingHorizontal: 16 }}
      ListEmptyComponent={<Text style={styles.muted}>No hay informes todavía.</Text>}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" style={styles.listRow} onPress={() => setEditing(item)}>
          <Text style={styles.body} numberOfLines={2}>{item.draft.title.trim() || "Sin título"}</Text>
          <Text style={styles.muted}>{formatDate(item.draft.date)}{item.hasChanges ? " · Borrador" : ""}</Text>
        </Pressable>
      )} />
    <View style={styles.footer}>
      {hasServer && !linked && <Pressable accessibilityRole="button" onPress={() => setLinking(true)}
        style={{ alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 12 }}>
        <Text style={styles.muted}>Vincular dispositivo</Text>
      </Pressable>}
      <Button label="+ Informe" primary large onPress={() => void newReport()} disabled={creating} />
    </View>
    {linking && <LinkDevice dismiss={() => setLinking(false)} linked={() => {
      setLinked(true);
      setLinking(false);
      void refresh();
    }} />}
    {editingProfile && <ProfileForm current={profile} cancel={() => setEditingProfile(false)} done={updated => {
      setProfile(updated);
      setEditingProfile(false);
    }} />}
  </>;
}

export default function App() {
  return <SafeAreaProvider>
    <StatusBar barStyle="dark-content" />
    <SafeAreaView style={styles.safe}>
      <View style={styles.frame}><Application /></View>
    </SafeAreaView>
  </SafeAreaProvider>;
}
