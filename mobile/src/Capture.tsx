import { CameraView } from "expo-camera";
import { File } from "expo-file-system";
import { useRef, useState } from "react";
import { Image, Text, View } from "react-native";
import type { PhotoSource } from "./photos";
import { Button, Dialog, styles } from "./ui";

function discard(source: PhotoSource | null) {
  if (!source) return;
  try {
    const file = new File(source.uri);
    if (file.exists) file.delete();
  } catch { /* Camera snapshots are cached. */ }
}

export function Capture({ onClose, onUse }: { onClose(): void; onUse(source: PhotoSource): Promise<void> }) {
  const camera = useRef<CameraView>(null);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const [ready, setReady] = useState(false);
  const [shot, setShot] = useState<PhotoSource | null>(null);
  const [error, setError] = useState("");

  async function take() {
    if (!ready || !camera.current || busy.current) return;
    busy.current = true;
    setWorking(true);
    setError("");
    try {
      const photo = await camera.current.takePictureAsync({ quality: 0.78 });
      if (!photo) throw new Error();
      setShot(photo);
      setReady(false);
    } catch {
      setError("No se pudo tomar la foto. Inténtalo otra vez.");
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  async function use() {
    if (!shot || busy.current) return;
    busy.current = true;
    setWorking(true);
    setError("");
    try {
      await onUse(shot);
      discard(shot);
    } catch {
      setError("No se pudo guardar la foto. Inténtalo otra vez.");
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  function close() {
    if (busy.current) return;
    discard(shot);
    onClose();
  }

  return <Dialog onClose={close}>
    <Text accessibilityRole="header" style={styles.heading}>Tomar foto</Text>
    {shot
      ? <Image accessibilityLabel="Foto tomada" source={{ uri: shot.uri }}
          resizeMode="contain" resizeMethod="resize" style={{ flex: 1, backgroundColor: "#222" }} />
      : <CameraView ref={camera} style={{ flex: 1 }} facing="back" mode="picture"
          onCameraReady={() => setReady(true)}
          onMountError={() => { setReady(false); setError("No se pudo abrir la cámara."); }} />}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    {shot
      ? <View style={styles.row}>
          <Button label="Repetir" disabled={working} onPress={() => { discard(shot); setShot(null); setError(""); }} />
          <Button label="Usar foto" primary disabled={working} onPress={() => void use()} />
        </View>
      : <Button label="Tomar foto" primary large disabled={!ready || working} onPress={() => void take()} />}
    <Button label="Cancelar" disabled={working} onPress={close} />
  </Dialog>;
}
