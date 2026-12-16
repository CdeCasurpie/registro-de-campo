import { ReactNode, useState } from "react";
import {
  FlatList, Image, Modal, Pressable, StyleSheet, Text, TextInput, TextInputProps, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { appName, Choice, Option } from "./model";

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fff" },
  frame: { width: "100%", maxWidth: 560, alignSelf: "center", flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16 },
  section: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10, gap: 12 },
  header: { paddingHorizontal: 16, minHeight: 57, flexDirection: "row", alignItems: "center", gap: 8 },
  title: { color: "#202124", fontSize: 22, fontWeight: "500", flexShrink: 1 },
  heading: { fontSize: 18, fontWeight: "600", color: "#202124" },
  body: { fontSize: 16, color: "#202124" },
  muted: { fontSize: 14, color: "#5f6368", lineHeight: 20 },
  error: { fontSize: 14, color: "#772727", lineHeight: 20 },
  field: { gap: 5 },
  label: { fontSize: 14, color: "#292929" },
  input: {
    minHeight: 46, borderWidth: 1, borderColor: "#bdbdbd", borderRadius: 4,
    paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, color: "#202124",
  },
  button: {
    minHeight: 44, borderWidth: 1, borderColor: "#bdbdbd", borderRadius: 4,
    alignItems: "center", justifyContent: "center", paddingHorizontal: 12, paddingVertical: 8,
  },
  primary: { backgroundColor: "#262626", borderColor: "#262626" },
  primaryText: { color: "#fff", fontWeight: "500" },
  block: { minHeight: 52 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  footer: { borderTopWidth: 1, borderTopColor: "#dedede", padding: 10, gap: 8 },
  listRow: { borderBottomWidth: 1, borderBottomColor: "#dedede", paddingVertical: 12, minHeight: 56, gap: 4 },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: "#dedede" },
  tab: { flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", borderTopWidth: 2, borderTopColor: "transparent" },
  activeTab: { backgroundColor: "#f1f1f1", borderTopColor: "#262626" },
});

export function Button({ label, onPress, primary = false, disabled = false, large = false }: {
  label: string; onPress(): void; primary?: boolean; disabled?: boolean; large?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    onPress={onPress} disabled={disabled}
    style={({ pressed }) => [
      styles.button, primary && styles.primary, large && styles.block,
      (pressed || disabled) && { opacity: disabled ? 0.45 : 0.72 },
    ]}>
    <Text style={[styles.label, primary && styles.primaryText, large && { fontSize: 16 }]}>{label}</Text>
  </Pressable>;
}

export function ShareIconButton({ label, onPress, disabled = false }: {
  label: string; onPress(): void; disabled?: boolean;
}) {
  const dot = { position: "absolute", width: 6, height: 6, borderRadius: 3, backgroundColor: "#262626" } as const;
  const line = { position: "absolute", left: 4, width: 16, height: 2, backgroundColor: "#262626" } as const;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.button, { minWidth: 48, opacity: disabled ? 0.45 : pressed ? 0.72 : 1 }]}>
    <View style={{ width: 24, height: 24 }} accessible={false}>
      <View style={[line, { top: 7, transform: [{ rotate: "-30deg" }] }]} />
      <View style={[line, { top: 15, transform: [{ rotate: "30deg" }] }]} />
      <View style={[dot, { left: 1, top: 9 }]} />
      <View style={[dot, { left: 17, top: 1 }]} />
      <View style={[dot, { left: 17, top: 17 }]} />
    </View>
  </Pressable>;
}

export function Header({ onBack }: { onBack?: () => void }) {
  return <View style={styles.header}>
    {onBack && <Pressable onPress={onBack} accessibilityLabel="Retroceder" accessibilityRole="button"
      style={{ minWidth: 44, minHeight: 44, justifyContent: "center" }}>
      <Text style={{ fontSize: 26, color: "#262626" }}>‹</Text>
    </Pressable>}
    <Image source={require("../assets/icon.png")} accessible={false}
      style={{ width: 32, height: 32, borderRadius: 7 }} />
    <Text accessibilityRole="header" style={styles.title}>{appName}</Text>
  </View>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput {...props} accessibilityLabel={label}
      style={[styles.input, props.multiline && { minHeight: 92, textAlignVertical: "top" }, props.style]}
      placeholderTextColor="#666" />
  </View>;
}

export function Dialog({ children, onClose }: { children: ReactNode; onClose(): void }) {
  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={styles.safe}>
      <View style={[styles.frame, styles.content, { gap: 12 }]}>{children}</View>
    </SafeAreaView>
  </Modal>;
}

export function CatalogField({ label, value, items, onChange }: {
  label: string; value: Choice; items: Option[]; onChange(choice: Choice): void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = items.filter(item => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <>
    <View style={[styles.row, { alignItems: "flex-end" }]}>
      <View style={{ flex: 1 }}>
        <Field label={label} value={value.name} maxLength={100} placeholder="Escribe o elige"
          onChangeText={name => onChange({ id: null, name })} />
      </View>
      <Button label={`Elegir ${label.toLocaleLowerCase()}`} disabled={!items.length}
        onPress={() => { setQuery(""); setOpen(true); }} />
    </View>
    {open && <Dialog onClose={() => setOpen(false)}>
      <Text style={styles.heading}>{label}</Text>
      <Field label="Buscar" value={query} onChangeText={setQuery} />
      <FlatList data={selected} keyExtractor={item => item.id} keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Text style={styles.muted}>No hay resultados. Puedes escribir el nombre en el formulario.</Text>}
        renderItem={({ item }) => <Pressable accessibilityRole="button" style={styles.listRow}
          onPress={() => { onChange(item); setOpen(false); }}>
          <Text style={styles.body}>{item.name}</Text>
        </Pressable>} />
      <Button label="Cerrar" onPress={() => setOpen(false)} />
    </Dialog>}
  </>;
}
