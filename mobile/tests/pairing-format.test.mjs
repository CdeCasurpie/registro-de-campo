import assert from "node:assert/strict";
import { test } from "node:test";
import { isTechnicianAlias } from "../src/pairing-format.ts";

test("acepta alias nuevos y conserva las vinculaciones con TEC", () => {
  for (const alias of ["LIMA-01", "CUADRILLA_2", "027", "A", "TEC-014", "A".repeat(32)]) {
    assert.ok(isTechnicianAlias(alias), alias);
  }
  for (const alias of ["", "_LIMA", "LIMA 01", "LIMA\n", "LIMA/01", "A".repeat(33), 27, null]) {
    assert.equal(isTechnicianAlias(alias), false, String(alias));
  }
});
