import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultPdfFilename, normalizePdfFilename } from "../src/pdf-filename.ts";

test("formatea el nombre con la fecha local del informe tal como fue guardada", () => {
  assert.equal(defaultPdfFilename("Contrata Sur", "2026-12-11", "Inspección eléctrica"),
    "Contrata Sur_11Dic26_Inspección eléctrica.pdf");
  assert.equal(defaultPdfFilename("Contrata", "2027-01-02", "Informe"), "Contrata_02Ene27_Informe.pdf");
});

test("el nombre editado no puede crear rutas, una doble extensión ni nombres vacíos", () => {
  assert.equal(normalizePdfFilename("../Revisión: Lima.PDF.pdf"), "Revisión Lima.pdf");
  assert.equal(normalizePdfFilename("%2Faux#plan?.PDF"), "2Faux plan.pdf");
  assert.equal(normalizePdfFilename(".../?.pdf", "Alternativo.pdf"), "Alternativo.pdf");
  assert.ok(Buffer.byteLength(normalizePdfFilename("📋".repeat(100))) <= 184);
});

test("un nombre de contrata largo no elimina la fecha ni el título del informe", () => {
  const name = defaultPdfFilename("📋".repeat(100), "2026-12-11", "Inspección eléctrica");
  assert.ok(name.endsWith("_11Dic26_Inspección eléctrica.pdf"));
  assert.ok(Buffer.byteLength(name) <= 184);
});
