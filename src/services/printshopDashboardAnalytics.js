import {
  getRequestCertificateLabel,
  isCertificateLikeRequest,
  isVisibleCertificateRecord,
} from "./certificateStats.js";
import { normalizeCertificateStatus } from "../utils/certificateHistory.js";
import { PRINT_REQUEST_TIME_ZONE } from "../utils/printRequestDateTime.js";
import { getRequestTeacherName } from "../utils/printRequestMetadata.js";
import { BATCH_STATUS, normalizeProductionBatchStatus } from "../utils/productionBatches.js";
import { getSupplyStockStatus, normalizeSupplyNumber } from "../utils/supplyStock.js";

export { CERTIFICATE_QUICK_RANGES } from "./certificateStats.js";

export const analyticsCategories = [
  { key: "certificates", label: "Certificados", icon: "certificates" },
  { key: "books", label: "Libros", icon: "books" },
  { key: "production", label: "Producción", icon: "batches" },
  { key: "supplies", label: "Insumos", icon: "supplies" },
];

const DAY = 86_400_000;
const calendarFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: PRINT_REQUEST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const dayLabel = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("es-MX", { month: "short", year: "2-digit", timeZone: "UTC" });
const numberLabel = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });

function exactTimeOf(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isFinite(date?.getTime()) ? date.getTime() : null;
}

function timeOf(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? date.getTime() : null;
  }
  const exactTime = exactTimeOf(value);
  if (exactTime === null) return null;
  const date = new Date(exactTime);

  // La escala usa días y horas de Imprenta en UTC nominal para trabajar con
  // fechas de calendario y timestamps en el mismo huso, inclusive al cambiar de mes.
  const parts = Object.fromEntries(calendarFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second), date.getUTCMilliseconds()
  );
}

function firstTime(...values) {
  for (const value of values) {
    const time = timeOf(value);
    if (time !== null) return time;
  }
  return null;
}

function periodOf(filters, now) {
  const endNow = timeOf(now);
  const today = Math.floor(endNow / DAY) * DAY;
  const date = new Date(today);
  let start = null;
  let end = endNow;
  switch (filters.rangeKey || "month") {
    case "today":
      start = today;
      break;
    case "week":
      start = today - ((date.getUTCDay() + 6) % 7) * DAY;
      break;
    case "month":
      start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
      break;
    case "last30":
      start = today - 29 * DAY;
      break;
    case "year":
      start = Date.UTC(date.getUTCFullYear(), 0, 1);
      break;
    case "custom": {
      start = timeOf(filters.startDate);
      const endDate = timeOf(filters.endDate);
      if (start === null || endDate === null) return { valid: false, note: "Selecciona ambas fechas." };
      if (endDate < start || start > endNow) return { valid: false, note: "Selecciona un rango válido de fechas transcurridas." };
      end = Math.min(endDate + DAY - 1, endNow);
      break;
    }
    default:
      break;
  }
  return { start, end, valid: true };
}

function inPeriod(time, period) {
  return period.valid && time !== null
    && (period.start === null || time >= period.start) && time <= period.end;
}

function previousPeriod(period) {
  if (!period.valid || period.start === null) return { valid: false };
  return { start: period.start - (period.end - period.start + 1), end: period.start - 1, valid: true };
}

function changeLabel(current, previous, period, unit) {
  if (!period.valid) return unit;
  if (!previous) return current ? unit + " · sin registros previos" : unit;
  const delta = Math.round((current - previous) * 100 / previous);
  return unit + " · " + (delta > 0 ? "+" : "") + delta + "% vs. periodo anterior";
}

function quantity(value) {
  return Math.max(0, normalizeSupplyNumber(value));
}

function sum(records, valueOf) {
  return records.reduce((total, record) => total + valueOf(record), 0);
}

function valueOf(records, field) {
  return sum(records, (record) => quantity(record[field]));
}

function facet(key, label, values) {
  const choices = new Map();
  for (const item of values) {
    const value = typeof item === "object" ? item?.value : item;
    if (value) choices.set(value, typeof item === "object" ? item.label : value);
  }
  const options = Array.from(choices, ([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "es-MX", { numeric: true }));
  return { key, label, options };
}

function matches(filter, actual) {
  return !filter || filter === actual;
}

/** @type {(record: unknown) => number} */
const countRecord = () => 1;

/**
 * @template Record
 * @param {Record[]} records
 * @param {(record: Record) => string} labelOf
 * @param {(record: Record) => number} [valueOfRecord]
 */
function group(records, labelOf, valueOfRecord = countRecord) {
  const totals = new Map();
  for (const record of records) {
    const label = labelOf(record);
    const increment = valueOfRecord(record);
    if (label && increment > 0) totals.set(label, (totals.get(label) || 0) + increment);
  }
  return Array.from(totals, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "es-MX"));
}

function metric(label, value, tone, icon, helper) {
  return { label, value, tone, icon, helper };
}

/**
 * @template Record
 * @param {Record[]} records
 * @param {(record: Record) => number | null} timeOfRecord
 * @param {(record: Record) => number} [valueOfRecord]
 */
function events(records, timeOfRecord, valueOfRecord = countRecord) {
  return records.map((record) => ({ time: timeOfRecord(record), value: valueOfRecord(record) }))
    .filter(({ time, value }) => time !== null && value > 0);
}

function bucketsFor(overTime, period) {
  let first = period.start ?? Infinity;
  let last = period.end;
  if (period.start === null) {
    last = -Infinity;
    for (const { entries } of overTime) {
      for (const { time } of entries) {
        first = Math.min(first, time);
        last = Math.max(last, time);
      }
    }
  }
  const days = (last - first) / DAY;
  const bucket = days < 40 ? "day" : days < 365 * 3 ? "month" : "year";
  const start = keyOf(first);
  if (!period.valid || !Number.isFinite(start)) return { buckets: [], keyOf };

  let cursor = start;
  const buckets = [];
  while (cursor <= last) {
    const current = new Date(cursor);
    const label = bucket === "day" ? dayLabel.format(current)
      : bucket === "month" ? monthLabel.format(current) : String(current.getUTCFullYear());
    buckets.push({ key: cursor, label });
    if (bucket === "day") cursor += DAY;
    else if (bucket === "month") cursor = Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 1, 1);
    else cursor = Date.UTC(current.getUTCFullYear() + 1, 0, 1);
  }
  return { buckets, keyOf };

  function keyOf(time) {
    if (bucket === "day") return Math.floor(time / DAY) * DAY;
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), bucket === "month" ? date.getUTCMonth() : 0, 1);
  }
}

function chart(title, unit, period, series) {
  const selected = series.map((item) => ({
    ...item,
    entries: item.entries.filter(({ time }) => inPeriod(time, period)),
  }));
  const hasEvents = selected.some(({ entries }) => entries.length > 0);
  const { buckets, keyOf } = hasEvents ? bucketsFor(selected, period) : { buckets: [] };
  return {
    title,
    unit,
    series: selected.map(({ label, tone, entries }) => {
      const totals = new Map();
      for (const { time, value } of entries) {
        const key = keyOf(time);
        totals.set(key, (totals.get(key) || 0) + value);
      }
      return { label, tone, points: buckets.map(({ key, label }) => ({ label, value: totals.get(key) || 0 })) };
    }),
  };
}

const recordDate = (record) => timeOf(record.createdAt);
const requestDate = (request) => firstTime(request.createdAt, request.requestDate);
const distribution = (label, title, items) => ({ label, title, items });
const visible = (records = []) => records.filter(isVisibleCertificateRecord);
const indexById = (records) => new Map(records.filter(({ id }) => id).map((record) => [record.id, record]));

function certificateStatus(request) {
  const status = normalizeCertificateStatus(request.status, "");
  if (status === "Entregado") return "Entregada";
  if (status === "Cancelado") return "Cancelada";
  return request.status || "Solicitud recibida";
}

function requesterOf(request) {
  return request?.requesterName || request?.requesterArea || "";
}

function certificateTypeOf(record) {
  return record.certificateType || record.requestType || "Certificado";
}

function isCertificateRequest(request) {
  return isCertificateLikeRequest(request)
    || request.internalCertificateRequest === true
    || request.requestType === "Reconocimiento";
}

function requestDocuments(request) {
  const students = Array.isArray(request.students) ? request.students : [];
  const groups = new Map((request.internalCertificateSummary?.groups || []).map((group) => [group.groupId, group]));
  if (request.internalCertificateRequest && students.length) {
    return students.map((student) => {
      const group = groups.get(student.groupId);
      return {
        level: student.fields?.level || student.level || request.level || "No aplica",
        requestType: student.certificateType || group?.certificateType || certificateTypeOf(request),
        name: group?.templateName || getRequestCertificateLabel(request),
        quantity: 1,
      };
    });
  }
  return [{
    level: request.level || "No aplica",
    requestType: certificateTypeOf(request),
    name: getRequestCertificateLabel(request),
    quantity: quantity(request.requestedQuantity) || students.length,
  }];
}

function certificateAnalytics(data, filters, period) {
  const requests = visible(data.requests).filter(isCertificateRequest);
  const requestsById = indexById(requests);
  const documentsByRequest = new Map(requests.map((request) => [request, requestDocuments(request)]));
  const matchesDocument = (document) => matches(filters.level, document.level)
    && matches(filters.requestType, document.requestType);
  const matchesRequest = (request) => matches(filters.requesterName, requesterOf(request))
    && matches(filters.teacherName, getRequestTeacherName(request, ""))
    && matches(filters.status, request ? certificateStatus(request) : "");
  const selected = requests.filter(matchesRequest).map((request) => ({
    request,
    date: requestDate(request),
    documents: documentsByRequest.get(request).filter(matchesDocument),
  })).filter(({ documents }) => documents.length);
  const current = selected.filter(({ date }) => inPeriod(date, period));
  const prev = previousPeriod(period);
  const previous = selected.filter(({ date }) => inPeriod(date, prev));
  const requestedUnits = ({ documents }) => valueOf(documents, "quantity");
  const currentCertificates = visible(data.certificates).filter((certificate) => {
    const request = requestsById.get(certificate.requestId);
    return matchesDocument({
      level: certificate.level || request?.level || "No aplica",
      requestType: certificateTypeOf(certificate),
    }) && matches(filters.requesterName, requesterOf(request || certificate))
      && matches(filters.teacherName, getRequestTeacherName(certificate, getRequestTeacherName(request, "")))
      && matches(filters.status, request ? certificateStatus(request) : "");
  });
  const delivered = currentCertificates.filter((certificate) => normalizeCertificateStatus(certificate.status) === "Entregado");
  const currentDeliveries = delivered.filter((certificate) => inPeriod(timeOf(certificate.deliveredAt), period));
  const generated = currentCertificates.filter((certificate) => inPeriod(firstTime(certificate.generatedAt, certificate.pdfSavedAt), period));
  const requested = sum(current, requestedUnits);
  const statusGroup = group(current, ({ request }) => certificateStatus(request));
  const byStatus = new Map(statusGroup.map(({ label, count }) => [label, count]));
  const pending = (byStatus.get("Solicitud recibida") || 0) + (byStatus.get("Datos incompletos") || 0);
  const cancelled = byStatus.get("Cancelada") || 0;
  const active = ["En revisión", "Aprobada", "En producción", "En revisión de calidad", "Lista para entrega"]
    .reduce((count, status) => count + (byStatus.get(status) || 0), 0);
  const sourceDocuments = Array.from(documentsByRequest.values()).flat();
  const docs = current.flatMap(({ documents }) => documents);
  const levels = group(current.flatMap(({ documents }) => [...new Set(documents.map((document) => document.level))]), (level) => level);
  const types = group(docs, ({ requestType }) => requestType, ({ quantity }) => quantity);
  const missingDeliveries = delivered.filter((certificate) => timeOf(certificate.deliveredAt) === null).length;
  return {
    metrics: [
      metric("Solicitados", requested, "blue", "requests", changeLabel(requested, sum(previous, requestedUnits), prev, "Documentos; " + current.length + " solicitudes")),
      metric("Entregados", currentDeliveries.length, "green", "ready", "Documentos con fecha de entrega"),
      metric("En proceso", active, "orange", "batches", "Solicitudes del periodo"),
      metric("Pendientes", pending, "purple", "alert", "Solicitudes del periodo"),
      metric("Cancelados", cancelled, "red", "critical", "Solicitudes del periodo"),
      metric("Generados", generated.length, "blue", "certificates", "Documentos con fecha de generación"),
    ],
    filters: [
      facet("level", "Nivel", sourceDocuments.map(({ level }) => level)),
      facet("requestType", "Tipo", sourceDocuments.map(({ requestType }) => requestType)),
      facet("requesterName", "Solicitante", requests.map(requesterOf)),
      facet("teacherName", "Maestro", [...requests, ...visible(data.certificates)].map((record) => getRequestTeacherName(record, ""))),
      facet("status", "Estado", requests.map(certificateStatus)),
    ],
    chart: chart("Certificados solicitados vs. entregados", "Documentos", period, [
      { label: "Solicitados", tone: "blue", entries: events(selected, ({ date }) => date, (entry) => requestedUnits(entry)) },
      { label: "Entregados", tone: "green", entries: events(delivered, (certificate) => timeOf(certificate.deliveredAt)) },
    ]),
    rankings: [
      distribution("Certificados", "Certificados más solicitados · documentos", group(docs, ({ name }) => name, ({ quantity }) => quantity).slice(0, 6)),
      distribution("Solicitantes", "Principales solicitantes · solicitudes", group(current, ({ request }) => requesterOf(request) || "Sin solicitante").slice(0, 6)),
      distribution("Maestros", "Docentes con más solicitudes", group(current, ({ request }) => getRequestTeacherName(request, "Sin maestro")).slice(0, 6)),
    ],
    distributions: [
      distribution("Nivel", "Solicitudes por nivel", levels),
      distribution("Tipo", "Documentos por tipo", types),
      distribution("Estado", "Solicitudes por estado", statusGroup),
    ],
    note: [
      levels.reduce((total, { count }) => total + count, 0) > current.length
        ? "Una solicitud con varios niveles cuenta en cada nivel." : "",
      missingDeliveries > 0 ? missingDeliveries + " documentos entregados carecen de fecha registrada y quedan fuera de la serie." : "",
    ].filter(Boolean).join(" "),
  };
}

function inventoryState(item) {
  if (quantity(item.currentStock) === 0) return "Agotados";
  if (isBelowMinimum(item)) return "Stock bajo";
  return "Con existencias";
}

function isBelowMinimum(item) {
  return quantity(item.minStock) > 0 && quantity(item.currentStock) < quantity(item.minStock);
}

function namedOptions(records, nameOf) {
  return records.map((record) => ({ value: record.id, label: nameOf(record) }));
}

function bookAnalytics(data, filters, period) {
  const books = visible(data.products).filter((item) => item.category === "Libro");
  const bookById = indexById(books);
  const inventory = visible(data.inventory).filter((item) => bookById.has(item.productId));
  const inventoryById = indexById(inventory);
  const requestsById = indexById(visible(data.requests));
  const sourceBatches = visible(data.batches).filter(({ productId }) => bookById.has(productId));
  const bookId = (movement) => movement.productId || inventoryById.get(movement.inventoryId)?.productId;
  const campusOf = (movement) => movement.campus || requestsById.get(movement.requestId)?.campus || "";
  const stockSelected = (productId) => {
    const product = bookById.get(productId);
    return Boolean(product) && matches(filters.productId, productId)
      && matches(filters.level, product.level || "No aplica")
      && matches(filters.category, product.productionType || "");
  };
  const stock = inventory.filter((item) => stockSelected(item.productId));
  const sourceMovements = visible(data.inventoryMovements).filter((movement) => bookById.has(bookId(movement)));
  const movements = sourceMovements.filter((movement) => stockSelected(bookId(movement))
    && matches(filters.movementType, movement.type) && matches(filters.campus, campusOf(movement))
    && inPeriod(recordDate(movement), period));

  // El movimiento de entrada de un lote registra la producción ingresada. Se
  // usa primero para contar las mismas unidades una sola vez en ambas fuentes.
  const isProductionEntry = (movement) => movement.type === "Entrada"
    && Boolean(movement.batchId || movement.batchFolio || movement.reason === "Lote de producción finalizado");
  const recordedProduction = sourceMovements.filter(isProductionEntry);
  const recordedIds = new Set(recordedProduction.map(({ batchId }) => batchId).filter(Boolean));
  const recordedFolios = new Set(recordedProduction.map(({ batchFolio }) => batchFolio).filter(Boolean));
  const legacyProduction = sourceBatches.filter((batch) => !filters.campus && matches(filters.movementType, "Entrada")
    && stockSelected(batch.productId) && !recordedIds.has(batch.id) && !recordedFolios.has(batch.folio)
    && isComplete(batch) && inPeriod(completionTime(batch), period));
  const productionEntries = movements.filter(isProductionEntry);
  const outputs = movements.filter((movement) => movement.type === "Salida");
  const movementName = (movement) => bookById.get(bookId(movement))?.name || movement.productName || "Libro";
  const stockName = (item) => bookById.get(item.productId)?.name || item.productName || "Libro";
  const bookUnits = (record) => quantity(record.quantity);
  const batchUnits = (batch) => quantity(batch.approvedQuantity ?? batch.producedQuantity);

  return {
    metrics: [
      metric("Producidos", sum(productionEntries, bookUnits) + sum(legacyProduction, batchUnits), "blue", "batches", "Libros en producciones finalizadas"),
      metric("Distribuidos", sum(outputs, bookUnits), "green", "ready", "Libros en salidas registradas"),
      metric("Disponibles hoy", valueOf(stock, "currentStock"), "blue", "inventory", "Existencias actuales"),
      metric("Stock bajo hoy", stock.filter((item) => inventoryState(item) === "Stock bajo").length, "orange", "alert", "Registros de inventario"),
      metric("Agotados hoy", stock.filter((item) => inventoryState(item) === "Agotados").length, "red", "critical", "Registros de inventario"),
    ],
    filters: [
      facet("productId", "Libro", namedOptions(books, (product) => product.name || product.id)),
      facet("level", "Nivel", books.map((product) => product.level || "No aplica")),
      facet("category", "Tipo de producción", books.map((product) => product.productionType)),
      facet("campus", "Plantel", sourceMovements.map(campusOf)),
      facet("movementType", "Movimiento", sourceMovements.map((movement) => movement.type)),
    ],
    chart: chart("Producción finalizada y distribución", "Libros", period, [
      { label: "Producidos", tone: "blue", entries: [...events(productionEntries, recordDate, bookUnits), ...events(legacyProduction, completionTime, batchUnits)] },
      { label: "Distribuidos", tone: "green", entries: events(outputs, recordDate, bookUnits) },
    ]),
    rankings: [
      distribution("Movimientos", "Libros con mayor movimiento · unidades", group(movements, movementName, bookUnits).slice(0, 6)),
      distribution("Demanda", "Libros con mayor demanda registrada · salidas", group(outputs, movementName, bookUnits).slice(0, 6)),
      distribution("Existencias", "Existencias actuales · libros", group(stock, stockName, (item) => quantity(item.currentStock)).slice(0, 6)),
    ],
    distributions: [
      distribution("Nivel", "Libros disponibles hoy por nivel", group(stock, (item) => bookById.get(item.productId)?.level || "No aplica", (item) => quantity(item.currentStock))),
      distribution("Existencias", "Registros de inventario por estado", group(stock, inventoryState)),
    ],
    note: "El periodo, el plantel y el tipo de movimiento aplican al historial. Las existencias actuales se filtran por libro, nivel y tipo de producción.",
  };
}

const completedBatchStatuses = new Set([BATCH_STATUS.INVENTORIED, BATCH_STATUS.CLOSED]);
const inactiveBatchStatuses = new Set([...completedBatchStatuses, BATCH_STATUS.CANCELLED]);
const batchStatus = (batch) => normalizeProductionBatchStatus(batch.status);

function isComplete(batch) {
  return (batch.inventoryApplied === true && batchStatus(batch) !== BATCH_STATUS.CANCELLED)
    || completedBatchStatuses.has(batchStatus(batch));
}

function completionTime(batch) {
  return firstTime(batch.completedAt, batch.finalizedAt, batch.inventoryAppliedAt);
}

function productionAnalytics(data, filters, period) {
  const source = visible(data.batches);
  const productsById = indexById(visible(data.products));
  const productName = (batch) => batch.productName || productsById.get(batch.productId)?.name || "Sin producto";
  const batchLevel = (batch) => batch.level || productsById.get(batch.productId)?.level || "No aplica";
  const sourceSelected = source.filter((batch) => matches(filters.productId, batch.productId)
    && matches(filters.level, batchLevel(batch)) && matches(filters.status, batchStatus(batch)));
  const created = sourceSelected.filter((batch) => inPeriod(recordDate(batch), period));
  const active = created.filter((batch) => !inactiveBatchStatuses.has(batchStatus(batch)) && !isComplete(batch));
  const completed = sourceSelected.filter((batch) => isComplete(batch) && inPeriod(completionTime(batch), period));
  const reportable = created.filter((batch) => batchStatus(batch) !== BATCH_STATUS.CANCELLED);
  const planned = valueOf(reportable, "plannedQuantity");
  const produced = valueOf(reportable, "producedQuantity");
  const approved = valueOf(reportable, "approvedQuantity");
  const rejected = valueOf(reportable, "rejectedQuantity");
  const completedCohort = reportable.filter((batch) => isComplete(batch)
    && inPeriod(completionTime(batch), { start: null, end: period.end, valid: period.valid }));
  const completedPlanned = valueOf(completedCohort, "plannedQuantity");
  const completedProduced = valueOf(completedCohort, "producedQuantity");
  const durations = completed.flatMap((batch) => {
    const start = exactTimeOf(batch.startedPrintingAt);
    const end = [batch.completedAt, batch.finalizedAt, batch.inventoryAppliedAt]
      .map(exactTimeOf).find((time) => time !== null);
    return start !== null && end !== undefined && end >= start ? [(end - start) / DAY] : [];
  });
  const metrics = [
    metric("Lotes creados", created.length, "blue", "batches", "Por fecha de alta"),
    metric("Lotes activos", active.length, "orange", "batches", "Estado actual de lotes creados en el periodo"),
    metric("Lotes completados", completed.length, "green", "ready", "Por fecha de cierre registrada"),
    metric("Unidades producidas", produced, "blue", "inventory", "Avance actual de lotes creados en el periodo"),
    metric("Unidades aprobadas", approved, "green", "ready", "Lotes creados en el periodo"),
    metric("Unidades rechazadas", rejected, "red", "critical", "Lotes creados en el periodo"),
  ];
  if (completedPlanned > 0) {
    metrics.push(metric("Cumplimiento", numberLabel.format(100 * completedProduced / completedPlanned) + "%", "green", "target", "Producción real respecto al plan, en lotes cerrados al corte"));
  }
  if (durations.length) {
    metrics.push(metric("Tiempo de producción", numberLabel.format(sum(durations, (value) => value) / durations.length) + " d", "purple", "today", "Promedio desde inicio de impresión hasta cierre"));
  }
  return {
    metrics,
    filters: [
      facet("productId", "Producto", source.map((batch) => ({ value: batch.productId, label: productName(batch) }))),
      facet("level", "Nivel", source.map(batchLevel)),
      facet("status", "Estado del lote", source.map(batchStatus)),
    ],
    chart: chart("Producción planeada vs. avance actual", "Unidades de lote", period, [
      { label: "Planeadas", tone: "blue", entries: events(reportable, recordDate, (batch) => quantity(batch.plannedQuantity)) },
      { label: "Producidas", tone: "green", entries: events(reportable, recordDate, (batch) => quantity(batch.producedQuantity)) },
      { label: "Finalizadas", tone: "purple", entries: events(completed, completionTime, (batch) => quantity(batch.producedQuantity)) },
    ]),
    rankings: [
      distribution("Volumen", "Productos con mayor volumen producido", group(reportable, productName, (batch) => quantity(batch.producedQuantity)).slice(0, 6)),
      distribution("Planeación", "Productos con mayor volumen planeado", group(reportable, productName, (batch) => quantity(batch.plannedQuantity)).slice(0, 6)),
    ],
    distributions: [
      distribution("Estado", "Estado actual de lotes creados", group(created, batchStatus)),
    ],
    note: [
      "El plan y el avance se agrupan por fecha de alta del lote. La serie Finalizadas usa la fecha de cierre. Planeadas en total: " + numberLabel.format(planned) + ".",
      !durations.length ? "El tiempo medio requiere lotes con fechas registradas de inicio de impresión y cierre." : "",
    ].filter(Boolean).join(" "),
  };
}

function supplyAnalytics(data, filters, period) {
  const supplies = visible(data.supplies);
  const supplyById = indexById(supplies);
  const source = visible(data.supplyMovements).filter((movement) => supplyById.has(movement.supplyId));
  const selectedSupply = supplyById.get(filters.supplyId);
  const selectedUnit = filters.unit || selectedSupply?.stockUnit || "";
  const matchesSupply = (supply) => matches(filters.supplyId, supply.id) && matches(filters.category, supply.category);
  const stock = supplies.filter((supply) => matchesSupply(supply) && matches(selectedUnit, supply.stockUnit));
  const movements = source.filter((movement) => matchesSupply(supplyById.get(movement.supplyId))
    && matches(selectedUnit, movement.stockUnit) && matches(filters.movementType, movement.type)
    && inPeriod(recordDate(movement), period));
  const movementVolume = (movement) => selectedUnit ? quantity(movement.quantity) : 1;
  const ins = movements.filter((movement) => movement.type === "Entrada");
  const outs = movements.filter((movement) => movement.type === "Salida");
  const other = movements.filter((movement) => movement.type !== "Entrada" && movement.type !== "Salida");
  const stockStatuses = stock.map((item) => ({ item, status: getSupplyStockStatus(item) }));
  const movementUnit = selectedUnit || "Movimientos";
  const needsRestock = stockStatuses.filter(({ status }) => status.requiresAttention);
  return {
    metrics: [
      metric("Insumos registrados", stock.length, "blue", "supplies", "Catálogo activo"),
      metric("Con existencias hoy", stockStatuses.filter(({ status }) => !status.outOfStock).length, "green", "ready", "Inventario actual"),
      metric("Bajo mínimo hoy", stockStatuses.filter(({ status }) => status.belowMinimum).length, "orange", "alert", "Inventario actual"),
      metric("Agotados hoy", stockStatuses.filter(({ status }) => status.outOfStock).length, "red", "critical", "Inventario actual"),
      metric("Entradas", sum(ins, movementVolume), "blue", "movements", movementUnit),
      metric("Salidas", sum(outs, movementVolume), "green", "movements", movementUnit),
    ],
    filters: [
      facet("category", "Tipo de insumo", supplies.map((supply) => supply.category)),
      facet("supplyId", "Insumo", namedOptions(supplies, (supply) => supply.name || supply.id)),
      facet("movementType", "Movimiento", source.map((movement) => movement.type)),
      facet("unit", "Unidad histórica", source.map((movement) => movement.stockUnit)),
    ],
    chart: chart("Entradas, salidas y movimientos de insumos", movementUnit, period, [
      { label: "Entradas", tone: "blue", entries: events(ins, recordDate, movementVolume) },
      { label: "Salidas", tone: "green", entries: events(outs, recordDate, movementVolume) },
      ...(other.length ? [{ label: "Otros movimientos", tone: "orange", entries: events(other, recordDate, movementVolume) }] : []),
    ]),
    rankings: [
      distribution("Consumo", "Insumos con más salidas · " + movementUnit, group(outs, (movement) => supplyById.get(movement.supplyId)?.name || movement.supplyName, movementVolume).slice(0, 6)),
    ],
    distributions: [
      distribution("Existencias", "Insumos por estado actual", group(stockStatuses, ({ status }) => status.outOfStock ? "Agotado" : status.label)),
      distribution("Reposición", "Insumos que requieren reposición", group(needsRestock, ({ status }) => status.outOfStock ? "Agotado" : status.label)),
    ],
    note: selectedUnit
      ? "Las cantidades históricas usan únicamente la unidad " + selectedUnit + ". El periodo y el movimiento aplican al historial."
      : "El historial cuenta movimientos. Selecciona una unidad para consultar cantidades comparables. Las existencias muestran el estado actual.",
  };
}

const categories = {
  certificates: certificateAnalytics,
  books: bookAnalytics,
  production: productionAnalytics,
  supplies: supplyAnalytics,
};

export function buildPrintshopAnalytics(category, data = {}, filters = {}, now = new Date()) {
  const period = periodOf(filters, now);
  const result = (categories[category] || certificateAnalytics)(data, filters, period);
  return { ...result, note: period.note ? [period.note, result.note].filter(Boolean).join(" ") : result.note };
}
