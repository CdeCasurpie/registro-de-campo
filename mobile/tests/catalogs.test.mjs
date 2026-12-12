import assert from "node:assert/strict";
import { test } from "node:test";
import { contractorAfterDepartmentChange, contractorsForDepartment, parseCatalogs } from "../src/catalogs.ts";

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
  assert.throws(() => parseCatalogs({ ...old, penalties: [{ code: "P-01" }] }), /Catálogos/);
});
