import assert from "node:assert/strict";
import { test } from "node:test";
import { reportPdfInput } from "../src/report-pdf-input.ts";

const draft = {
  title: " Inspección eléctrica ",
  date: "2026-12-11",
  department: { name: "Lima" },
  contractor: { name: "Contrata Sur" },
  author: "Técnica de prueba",
  description: " Línea 1\nLínea 2 & notas. ",
  photos: Array.from({ length: 12 }, (_, index) => ({
    file: `photo-${index + 1}.jpg`, title: `Foto ${index + 1}`, description: "Evidencia", width: 1440, height: 1080,
  })),
};

test("envía al módulo nativo el texto y las rutas de 12 fotos, sin codificar imágenes", () => {
  const data = reportPdfInput(draft, "11/12/2026", file => `file:///evidence/${file}`);
  assert.equal(data.title, "Inspección eléctrica");
  assert.deepEqual(data.details, [
    { label: "CONTRATA", value: "Contrata Sur" },
    { label: "DEPARTAMENTO", value: "Lima" },
    { label: "FECHA DEL INFORME", value: "11/12/2026" },
    { label: "PREPARADO POR", value: "Técnica de prueba" },
  ]);
  assert.equal(data.description, "Línea 1\nLínea 2 & notas.");
  assert.equal(data.photos.length, 12);
  assert.deepEqual(data.photos[11], { uri: "file:///evidence/photo-12.jpg", title: "Foto 12", description: "Evidencia" });
  assert.deepEqual(data.penalties, []);
  assert.ok(JSON.stringify(data).length < 2000);
});

test("muestra el alias editado en el informe, sin incluir el celular ni el perfil actual", () => {
  const data = reportPdfInput({ ...draft, author: "  Equipo   Norte ", phone: "+51999999999" },
    "11/12/2026", file => file);
  assert.equal(data.details.find(row => row.label === "PREPARADO POR").value, "Equipo Norte");
  assert.doesNotMatch(JSON.stringify(data), /Técnica de prueba|51999999999/);
});

test("incluye las penalidades guardadas sin consultar el catálogo actual", () => {
  const withPenalties = { ...draft, penalties: [{ id: "p1", code: "P-01", description: "Descripción guardada" }] };
  const data = reportPdfInput(withPenalties, "11/12/2026", file => file);
  assert.deepEqual(data.penalties, [{ code: "P-01", description: "Descripción guardada" }]);
});
