import test from "node:test";
import assert from "node:assert/strict";
import { readPrintshopLocation, writePrintshopLocation } from "../src/utils/printshopRequestNavigation.js";

test("abre el detalle estable dentro de Solicitudes y reconoce enlaces de notificaciones anteriores", () => {
  assert.deepEqual(readPrintshopLocation("?page=print-shop&printTab=requests&printRequest=sol-184"), {
    section: "requests", requestId: "sol-184", certificateTool: "",
  });
  assert.deepEqual(readPrintshopLocation("?page=print-shop&printTab=requests&requestId=sol-184"), {
    section: "requests", requestId: "sol-184", certificateTool: "",
  });
  assert.deepEqual(readPrintshopLocation("?page=print-shop&requestId=sol-184"), {
    section: "requests", requestId: "sol-184", certificateTool: "",
  });
});

test("migra la pestaña anterior de Certificados a Historial o al detalle según el enlace", () => {
  assert.deepEqual(readPrintshopLocation("?page=print-shop&printTab=certificates"), {
    section: "dashboard", requestId: "", certificateTool: "history",
  });
  assert.deepEqual(readPrintshopLocation("?page=print-shop&printTab=certificates&requestId=anterior&printRequest=vigente"), {
    section: "requests", requestId: "vigente", certificateTool: "",
  });
  assert.deepEqual(readPrintshopLocation("?printTab=certificates&requestId=sol-184&certTool=individual"), {
    section: "requests", requestId: "sol-184", certificateTool: "individual",
  });
});

test("distingue herramientas generales y contextuales y mantiene los parámetros ajenos a Imprenta", () => {
  const destination = writePrintshopLocation(
    "https://ejemplo.invalid/?page=print-shop&campaign=enero&requestId=anterior#notas",
    { section: "requests", requestId: "sol-é", certificateTool: "history" },
  );
  assert.equal(destination, "/?page=print-shop&campaign=enero&printTab=requests&printRequest=sol-%C3%A9&certTool=history#notas");
  assert.deepEqual(readPrintshopLocation(new URL(destination, "https://ejemplo.invalid").search), {
    section: "requests", requestId: "sol-é", certificateTool: "history",
  });
  const backToRequest = writePrintshopLocation(destination, { section: "requests", requestId: "sol-é" });
  assert.equal(backToRequest, "/?page=print-shop&campaign=enero&printTab=requests&printRequest=sol-%C3%A9#notas");
  assert.equal(writePrintshopLocation(backToRequest, { section: "dashboard", certificateTool: "individual" }),
    "/?page=print-shop&campaign=enero&certTool=individual#notas");
});

test("un identificador de detalle inválido no se usa como ruta de Firestore", () => {
  assert.deepEqual(readPrintshopLocation("?printTab=requests&printRequest=sol%2Fcertificados&requestId=legacy"), {
    section: "requests", requestId: "", certificateTool: "",
  });
  assert.deepEqual(readPrintshopLocation("?printTab=requests&printRequest=..&certTool=foo"), {
    section: "requests", requestId: "", certificateTool: "",
  });
  assert.equal(writePrintshopLocation("/?printTab=requests", {
    section: "requests", requestId: "sol/certificados", certificateTool: "desconocida",
  }), "/?printTab=requests&page=print-shop");
});

test("las notificaciones de lotes, trabajos y reportes conservan su sección y sus parámetros al normalizarla", () => {
  assert.equal(readPrintshopLocation("?page=print-shop&printTab=batches&batchId=lote-42").section, "batches");
  assert.equal(readPrintshopLocation("?page=print-shop&printTab=production&jobId=imp-12").section, "production");
  assert.equal(readPrintshopLocation("?page=print-shop&printTab=reports&reportId=2027").section, "production");
  assert.equal(writePrintshopLocation("/?page=print-shop&printTab=reports&reportId=2027&ref=notificación", {
    section: "production",
  }), "/?page=print-shop&printTab=production&reportId=2027&ref=notificaci%C3%B3n");
  assert.equal(writePrintshopLocation("/?page=print-shop&printTab=batches&batchId=lote-42", {
    section: "requests",
  }), "/?page=print-shop&printTab=requests");
  assert.equal(readPrintshopLocation("?page=all-projects&requestId=otra-herramienta").requestId, "");
});
