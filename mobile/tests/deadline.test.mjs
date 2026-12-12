import assert from "node:assert/strict";
import { test } from "node:test";
import { DeadlineExceeded, withDeadline } from "../src/deadline.ts";

test("deja de esperar aunque el motor nativo nunca responda", async () => {
  await assert.rejects(withDeadline(new Promise(() => {}), 5), DeadlineExceeded);
});

test("limpia un PDF que llega después del plazo", async () => {
  let finish;
  let disposed = "";
  const native = new Promise(resolve => { finish = resolve; });
  await assert.rejects(withDeadline(native, 5, uri => { disposed = uri; }), DeadlineExceeded);
  finish("file:///cache/late.pdf");
  await native;
  assert.equal(disposed, "file:///cache/late.pdf");
});

test("devuelve resultados a tiempo y propaga errores reales", async () => {
  assert.equal(await withDeadline(Promise.resolve("file:///cache/ready.pdf"), 50), "file:///cache/ready.pdf");
  await assert.rejects(withDeadline(Promise.reject(Error("Sin espacio")), 50), /Sin espacio/);
});
