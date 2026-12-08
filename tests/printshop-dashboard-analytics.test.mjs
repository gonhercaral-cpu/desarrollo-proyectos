import assert from "node:assert/strict";
import test from "node:test";
import { buildPrintshopAnalytics } from "../src/services/printshopDashboardAnalytics.js";

const now = new Date("2026-12-08T17:00:00Z");
const metric = (model, label) => model.metrics.find((item) => item.label === label).value;
const chartValues = (model, label) => model.chart.series.find((series) => series.label === label).points.map(({ value }) => value);
const chartSum = (model, label) => chartValues(model, label).reduce((total, value) => total + value, 0);
const certificateType = "Certificado";

test("Certificados distingue documentos de solicitudes y agrupa entregas por fecha real", () => {
  const requests = [
    { id: "a", requestType: certificateType, requestedQuantity: 9, createdAt: "2026-11-28T19:00:00Z", requesterName: "Irene", level: "A1", status: "Entregada" },
    { id: "b", requestType: "Diploma", requestedQuantity: 3, createdAt: "2026-12-02T20:00:00Z", requesterName: "Irene", level: "A1", status: "En producción" },
    { id: "c", requestType: "Diploma", requestedQuantity: 18, createdAt: "2026-12-09", requesterName: "Irene", level: "A1", status: "Solicitud recibida" },
    { id: "d", requestType: certificateType, requestedQuantity: 6, createdAt: "2026-12-02", requesterName: "Mauricio", status: "Cancelada" },
  ];
  const certificates = [
    { id: "a1", requestId: "a", requestType: certificateType, status: "Entregado", generatedAt: "2026-11-30", deliveredAt: "2026-12-05", level: "A1" },
    { id: "a2", requestId: "a", requestType: certificateType, status: "Entregado", generatedAt: "2026-12-03", level: "A1" },
    { id: "a3", requestId: "a", requestType: certificateType, status: "Entregado", deliveredAt: "2026-12-08T18:00:00Z", level: "A1" },
    { id: "d1", requestId: "d", requestType: certificateType, status: "Entregado", deliveredAt: "2026-12-04" },
  ];
  const model = buildPrintshopAnalytics("certificates", { requests, certificates }, { requesterName: "Irene" }, now);
  assert.equal(metric(model, "Solicitados"), 3);
  assert.equal(metric(model, "Entregados"), 1);
  assert.equal(metric(model, "En proceso"), 1);
  assert.equal(metric(model, "Generados"), 1);
  assert.equal(chartSum(model, "Solicitados"), 3);
  assert.equal(chartSum(model, "Entregados"), 1);
  assert.match(model.note, /carecen de fecha/);
  assert.equal(model.distributions[0].items[0].count, 1);
});

test("Certificados cuenta una solicitud interna mixta una sola vez por cada nivel aplicable", () => {
  const requests = [{
    requestType: certificateType, requestedQuantity: 3, createdAt: "2026-12-04", status: "Solicitud recibida",
    internalCertificateRequest: true,
    students: [
      { certificateType, fields: { level: "A1" } },
      { certificateType: "Diploma", fields: { level: "A2" } },
      { certificateType: "Diploma", fields: { level: "A2" } },
    ],
  }];
  const model = buildPrintshopAnalytics("certificates", { requests }, { requestType: "Diploma" }, now);
  assert.equal(metric(model, "Solicitados"), 2);
  assert.equal(metric(model, "Pendientes"), 1);
  assert.deepEqual(model.distributions[0].items, [{ label: "A2", count: 1 }]);
});

test("El periodo personalizado usa la fecha civil de Imprenta y los periodos previos tienen el mismo corte", () => {
  const request = (createdAt) => ({ createdAt, requestType: certificateType, requestedQuantity: 1 });
  const requests = [
    request("2026-12-07T07:59:59Z"),
    request("2026-12-07T08:00:00Z"),
    request("2026-12-08T07:59:59Z"),
    request("2026-12-08T08:00:00Z"),
    request("2026-12-08T17:01:00Z"),
  ];
  const custom = buildPrintshopAnalytics("certificates", { requests }, {
    rangeKey: "custom", startDate: "2026-12-07", endDate: "2026-12-07",
  }, now);
  assert.equal(metric(custom, "Solicitados"), 2);
  assert.match(custom.metrics[0].helper, /\+100%/);
  const today = buildPrintshopAnalytics("certificates", { requests }, { rangeKey: "today" }, now);
  assert.equal(metric(today, "Solicitados"), 1);
  assert.match(today.metrics[0].helper, / 0%/);
});

test("Libros diferencia el stock actual, la producción única y las salidas por plantel", () => {
  const data = {
    products: [
      { id: "book", name: "Libro A", category: "Libro", level: "A1" },
      { id: "vinyl", name: "Vinil", category: "Vinil" },
    ],
    inventory: [
      { id: "stock", productId: "book", currentStock: 6, minStock: 7 },
      { id: "stock2", productId: "vinyl", currentStock: 100 },
    ],
    inventoryMovements: [
      { productId: "book", type: "Entrada", quantity: 7, batchId: "b", createdAt: "2026-12-02" },
      { productId: "book", type: "Entrada", quantity: 10, reason: "Stock inicial", createdAt: "2026-12-01" },
      { productId: "book", type: "Salida", quantity: 4, requestId: "r", createdAt: "2026-12-04" },
      { productId: "vinyl", type: "Salida", quantity: 12, createdAt: "2026-12-03" },
    ],
    batches: [
      { id: "b", productId: "book", status: "Finalizado", completedAt: "2026-12-02", approvedQuantity: 7 },
      { id: "legacy", productId: "book", status: "Cerrado", completedAt: "2026-12-05", approvedQuantity: 3 },
    ],
    requests: [{ id: "r", campus: "Plaza Estrella" }],
  };
  const model = buildPrintshopAnalytics("books", data, {}, now);
  assert.equal(metric(model, "Producidos"), 10);
  assert.equal(metric(model, "Distribuidos"), 4);
  assert.equal(metric(model, "Disponibles hoy"), 6);
  assert.equal(metric(model, "Stock bajo hoy"), 1);
  const filtered = buildPrintshopAnalytics("books", data, { campus: "Plaza Estrella", movementType: "Salida" }, now);
  assert.equal(metric(filtered, "Producidos"), 0);
  assert.equal(metric(filtered, "Distribuidos"), 4);
  assert.equal(metric(filtered, "Disponibles hoy"), 6);
});

test("Producción calcula cierre y tiempo a partir de hitos registrados", () => {
  const batches = [
    { status: "Finalizado", createdAt: "2026-12-02", completedAt: "2026-12-05T18:00:00Z", startedPrintingAt: "2026-12-03T18:00:00Z", plannedQuantity: 5, producedQuantity: 4, approvedQuantity: 3, rejectedQuantity: 1 },
    { status: "En impresión", createdAt: "2026-12-03", plannedQuantity: 100, producedQuantity: 2 },
    { status: "Cerrado", createdAt: "2026-11-30", completedAt: "2026-12-04" },
    { status: "Cancelado", createdAt: "2026-12-03", plannedQuantity: 99 },
  ];
  const model = buildPrintshopAnalytics("production", { batches }, {}, now);
  assert.equal(metric(model, "Lotes creados"), 3);
  assert.equal(metric(model, "Lotes activos"), 1);
  assert.equal(metric(model, "Lotes completados"), 2);
  assert.equal(metric(model, "Cumplimiento"), "80%");
  assert.equal(metric(model, "Tiempo de producción"), "2 d");
  assert.equal(chartSum(model, "Planeadas"), 105);
  assert.equal(chartSum(model, "Producidas"), 6);
});

test("Insumos cuenta movimientos mixtos y solo acumula cantidades de una unidad", () => {
  const supplies = [
    { id: "paper", stockUnit: "Hoja", category: "Papel", currentStock: 0, minStock: 20, idealStock: 50 },
    { id: "glue", stockUnit: "Mililitro", category: "Pegamento", currentStock: 20, minStock: 10, idealStock: 50 },
  ];
  const supplyMovements = [
    { supplyId: "paper", type: "Salida", stockUnit: "Hoja", quantity: 200, createdAt: "2026-12-03" },
    { supplyId: "glue", type: "Salida", stockUnit: "Mililitro", quantity: 500, createdAt: "2026-12-05" },
    { supplyId: "paper", type: "Entrada", stockUnit: "Resma", quantity: 20, createdAt: "2026-12-06" },
  ];
  const model = buildPrintshopAnalytics("supplies", { supplies, supplyMovements }, {}, now);
  assert.equal(model.chart.unit, "Movimientos");
  assert.equal(metric(model, "Salidas"), 2);
  assert.equal(metric(model, "Agotados hoy"), 1);
  const filtered = buildPrintshopAnalytics("supplies", { supplies, supplyMovements }, { unit: "Hoja" }, now);
  assert.equal(metric(filtered, "Salidas"), 200);
  assert.equal(metric(filtered, "Entradas"), 0);
  assert.equal(filtered.chart.unit, "Hoja");
});

test("Los intervalos mensuales comparten ejes y un periodo incompleto queda vacío", () => {
  const requests = [{
    requestType: certificateType, requestedQuantity: 1, createdAt: "2026-01-01T08:30:00Z",
  }, {
    requestType: certificateType, requestedQuantity: 2, createdAt: "2026-07-15T14:30:00Z",
  }];
  const year = buildPrintshopAnalytics("certificates", { requests }, { rangeKey: "year" }, now);
  assert.deepEqual(chartValues(year, "Solicitados"), [1, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0]);
  assert.equal(chartValues(year, "Entregados").length, 12);
  const custom = buildPrintshopAnalytics("certificates", { requests }, { rangeKey: "custom" }, now);
  assert.deepEqual(chartValues(custom, "Solicitados"), []);
  assert.match(custom.note, /ambas fechas/);
});
