import assert from "node:assert/strict";
import { test } from "node:test";
import { reportEmail, selectedEmailRecipients, toggleEmailRecipient } from "../src/report-email.ts";

const report = { contractor: { id: "c1", name: "  Contrata   Norte " }, author: " César Perales " };

test("arma el asunto, el mensaje y la firma sin imprimir una lista vacía de penalidades", () => {
  const { subject, body } = reportEmail(report);
  assert.equal(subject, "Informe de Campo Contrata Norte");
  assert.match(body, /^Saludos:\n\nEstimados señores de Contrata Norte:/);
  assert.match(body, /Se les exige tomar acción de inmediato/);
  assert.match(body, /Atte\.\nCésar Perales$/);
  assert.doesNotMatch(body, /Penalidades del informe:/);
});

test("preselecciona la lista, permite desmarcar y no agrega correos nuevos durante una sincronización", () => {
  const available = ["campo@example.com", "mesa@example.com"];
  const initial = new Set(available);
  assert.deepEqual(selectedEmailRecipients(available, initial), available);
  const reduced = toggleEmailRecipient(initial, available[0]);
  assert.deepEqual(selectedEmailRecipients(available, reduced), [available[1]]);
  assert.deepEqual(selectedEmailRecipients([available[0], "nuevo@example.com"], reduced), []);
  assert.deepEqual(selectedEmailRecipients(available, toggleEmailRecipient(reduced, available[0])), available);
});

test("las penalidades de la revisión están antes de la firma, sin datos del perfil", () => {
  const { body } = reportEmail({
    ...report, phone: "+51999999999",
    penalties: [
      { id: "p1", code: "P-01", description: "Falta evidencia" },
      { id: "p2", code: "P-02", description: "Equipo incompleto" },
    ],
  });
  assert.match(body, /Penalidades del informe:\n- P-01: Falta evidencia\n- P-02: Equipo incompleto\n\nAtte\./);
  assert.doesNotMatch(body, /51999999999/);
});
