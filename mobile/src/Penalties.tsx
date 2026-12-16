import { useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { sortPenaltyChoices, type PenaltyChoice } from "./catalogs";
import { Button, Dialog, Field, styles } from "./ui";

export function Penalties({ items, selected, onChange }: {
  items: PenaltyChoice[]; selected: PenaltyChoice[]; onChange(items: PenaltyChoice[]): void;
}) {
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const sorted = useMemo(() => sortPenaltyChoices(items), [items]);
  const available = sorted.filter(item => !selected.some(pick => pick.id === item.id || pick.code === item.code));
  const term = query.trim().toLocaleLowerCase();
  const filtered = available.filter(item => `${item.code} ${item.description}`.toLocaleLowerCase().includes(term));
  return <View style={styles.field}>
    <Text style={styles.label}>Penalidad</Text>
    {selected.map(item => <View key={item.id} style={[styles.row, styles.listRow]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.body}>{item.code}</Text>
        <Text style={styles.muted}>{item.description}</Text>
      </View>
      <Button label={`Quitar ${item.code}`} onPress={() => onChange(selected.filter(pick => pick.id !== item.id))} />
    </View>)}
    <Button label="Añadir penalidad" disabled={!available.length} onPress={() => { setQuery(""); setPicker(true); }} />
    {!items.length && <Text style={styles.muted}>No hay códigos disponibles en el catálogo.</Text>}
    {picker && <Dialog onClose={() => setPicker(false)}>
      <Text style={styles.heading} accessibilityRole="header">Añadir penalidad</Text>
      <Field label="Buscar código o descripción" value={query} onChangeText={setQuery} />
      <FlatList data={filtered} keyExtractor={item => item.id} keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Text style={styles.muted}>No hay códigos disponibles para esta búsqueda.</Text>}
        renderItem={({ item }) => (
          <Pressable style={styles.listRow} accessibilityRole="button"
            onPress={() => {
              // Copy the catalog description into the report rather than relying on future syncs.
              onChange([...selected, { id: item.id, code: item.code, description: item.description }]);
              setPicker(false);
            }}>
            <Text style={styles.body}>{item.code}</Text>
            <Text style={styles.muted}>{item.description}</Text>
          </Pressable>
        )} />
      <Button label="Cerrar" onPress={() => setPicker(false)} />
    </Dialog>}
  </View>;
}
