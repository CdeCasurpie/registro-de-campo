import assert from "node:assert/strict";
import { test } from "node:test";
import { contractorAfterDepartmentChange, contractorsForDepartment, emailsForContractor, parseCatalogs } from "../src/catalogs.ts";

const lima = { id: "lima", name: "Lima" };
const puno = { id: "puno", name: "Puno" };
const cusco = { id: "cusco", name: "Cusco" };
const external = { id: null, name: "Sin catálogo" };
const both = { id: "c1", name: "Contrata común" };
const onlyLima = { id: "c2", name: "Contrata Lima" };
const catalog = parseCatalogs({
  departments: [lima, puno, cusco], contractors: [both, onlyLima],
  contractor_links: [
    { department_id: lima.id, contractor_id: both.id },
    { department_id: puno.id, contractor_id: both.id },
    { department_id: lima.id, contractor_id: onlyLima.id },
  ],
  penalties: [{ id: "p1", code: "P-01", description: "Descripción" }],
});

test("una contrata puede aparecer en dos departamentos sin duplicarse", () => {
  assert.deepEqual(contractorsForDepartment(catalog, lima.id), [both, onlyLima]);
  assert.deepEqual(contractorsForDepartment(catalog, puno.id), [both]);
  assert.deepEqual(contractorsForDepartment(catalog, cusco.id), []);
  assert.deepEqual(contractorsForDepartment(catalog, external.id), []);
});

test("al cambiar de departamento solo se limpian las contratas incompatibles del catálogo", () => {
  assert.equal(contractorAfterDepartmentChange(catalog, lima, puno, both), both);
  assert.equal(contractorAfterDepartmentChange(catalog, lima, puno, external), external);
  assert.deepEqual(contractorAfterDepartmentChange(catalog, lima, puno, onlyLima), { id: null, name: "" });
});

test("el cliente tolera catálogos anteriores pero no muestra asociaciones inventadas", () => {
  const old = parseCatalogs({ departments: [lima], contractors: [both] });
  assert.deepEqual(contractorsForDepartment(old, lima.id), []);
  assert.deepEqual(old.penalties, []);
  assert.deepEqual(emailsForContractor(old, both), []);
  assert.throws(() => parseCatalogs({ ...old, penalties: [{ code: "P-01" }] }), /Catálogos/);
});

test("filtra los destinatarios nuevos por ID exacto, sin asociar contratas escritas a mano", () => {
  const data = parseCatalogs({
    departments: [lima], contractors: [both, onlyLima],
    contractor_emails: [
      { contractor_id: both.id, email: "Mesa@example.com" },
      { contractor_id: both.id, email: "mesa@example.COM" },
      { contractor_id: onlyLima.id, email: "mesa@example.com" },
      { contractor_id: both.id, email: "campo@example.com" },
      { contractor_id: onlyLima.id, email: "mal@example.com\n" },
      { contractor_id: "disabled", email: "otro@example.com" },
      { contractor_id: both.id, email: "No es un correo" },
    ],
  });
  assert.deepEqual(emailsForContractor(data, both), ["Mesa@example.com", "campo@example.com"]);
  assert.deepEqual(emailsForContractor(data, onlyLima), ["mesa@example.com"]);
  assert.deepEqual(emailsForContractor(data, { id: null, name: both.name }), []);
  assert.deepEqual(emailsForContractor(data, { id: "disabled", name: both.name }), []);
});

test("un campo opcional incorrecto no rompe la sincronización principal", () => {
  const data = parseCatalogs({ departments: [lima], contractors: [both], contractor_emails: "legacy" });
  assert.deepEqual(data.contractors, [both]);
  assert.deepEqual(data.contractorEmails, []);
});
