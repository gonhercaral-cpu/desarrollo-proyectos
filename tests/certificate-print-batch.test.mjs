import assert from "node:assert/strict";
import test from "node:test";
import { degrees, PDFDocument } from "pdf-lib";
import { assembleCertificatePrintPdf } from "../src/utils/certificatePrintBatch.js";

async function certificate(width, height, rotation = 0) {
  const pdf = await PDFDocument.create();
  pdf.addPage([width, height]).setRotation(degrees(rotation));
  return new Blob([await pdf.save()], { type: "application/pdf" });
}

test("consolida los originales en orden y conserva las hojas y sus giros", async () => {
  const pdfs = [
    await certificate(612, 792),
    await certificate(595.28, 841.89, 90),
    await certificate(612, 792),
  ];
  const students = [{ name: "Primero" }, { name: "Segundo" }, { name: "Tercero" }];
  const { blob, sheet } = await assembleCertificatePrintPdf(students, (_, index) => pdfs[index]);
  assert.equal(sheet, null);
  const batch = await PDFDocument.load(await blob.arrayBuffer());
  assert.deepEqual(batch.getPages().map((page) => ({
    ...page.getSize(), rotation: page.getRotation().angle,
  })), [
    { width: 612, height: 792, rotation: 0 },
    { width: 595.28, height: 841.89, rotation: 90 },
    { width: 612, height: 792, rotation: 0 },
  ]);
});

test("conserva el tamaño común al imprimir certificados con la misma hoja", async () => {
  const pdf = await certificate(612, 792, 90);
  const result = await assembleCertificatePrintPdf([{ name: "Primero" }, { name: "Segundo" }], () => pdf);
  assert.deepEqual(result.sheet, { width: 792, height: 612 });
});

test("interrumpe el lote si falta un original o un PDF es inválido", async () => {
  const pdf = await certificate(612, 792);
  const students = [{ name: "Primero" }, { name: "Segundo" }, { name: "Tercero" }];
  let requested = 0;
  await assert.rejects(
    assembleCertificatePrintPdf(students, () => (++requested === 2 ? new Blob(["inválido"]) : pdf)),
    /El PDF de Segundo no se pudo abrir/
  );
  assert.equal(requested, 2);
  await assert.rejects(
    assembleCertificatePrintPdf(students, () => { throw new Error("Falta el original."); }),
    /Falta el original/
  );
});
