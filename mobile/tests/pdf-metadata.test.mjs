import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { addReportMetadata } from "../src/pdf-metadata.ts";

test("oculta el crédito en Creator sin cambiar el contenido del informe", async () => {
  const original = await PDFDocument.create();
  const first = original.addPage([595, 842]);
  first.drawText("Informe técnico");
  const second = original.addPage([595, 842]);
  second.drawText("Fotografías");
  original.setProducer("Motor de impresión");

  const updated = await addReportMetadata(await original.saveAsBase64(), "Inspección de área", "Técnico de prueba");
  const result = await PDFDocument.load(updated, { updateMetadata: false });

  assert.equal(result.getCreator(), "Generador de Informes · CdeCasurpie · https://github.com/CdeCasurpie");
  assert.equal(result.getAuthor(), "Técnico de prueba");
  assert.equal(result.getTitle(), "Inspección de área");
  assert.equal(result.getProducer(), "Motor de impresión");
  assert.deepEqual(result.getPages().map(page => page.getSize()), [{ width: 595, height: 842 }, { width: 595, height: 842 }]);
});
