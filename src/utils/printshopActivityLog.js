// Motor determinista de la Bitácora de Imprenta.
//
// Todo lo que hay aquí es una proyección de lectura sobre `printshopLogs`:
// nunca modifica, elimina ni oculta registros originales. Sin IA ni servicios
// externos; las mismas entradas producen siempre las mismas actividades.

// Ventana de agrupación por proximidad. Los eventos por elemento (p. ej. un
// certificado por alumno) de una generación masiva se escriben en ráfaga; una
// cadena con huecos mayores a 90 s, o que dure más de 30 min, se considera otra
// operación. Valores conservadores: ante la duda se mantienen separados.
// Deben validarse contra una muestra real antes de ampliarlos (ver docs).
export const GROUP_GAP_MS = 90 * 1000;
export const GROUP_MAX_SPAN_MS = 30 * 60 * 1000;

const OPERATION_ID_FIELDS = ["operationId", "bulkOperationId", "correlationId", "batchOperationId", "executionId"];
const QUANTITY_FIELDS = ["quantity", "itemCount", "documentCount", "certificateCount", "count"];
const FAILURE_PATTERN = /(FAILED|FAILURE|ERROR)/;
const MAX_TEXT = 160;

// type -> presentación y reglas. `heuristic` habilita la agrupación por
// proximidad (solo eventos por elemento y no destructivos). `critical` fuerza
// visibilidad individual aun con identificador de operación.
const ACTIONS = {
  REQUEST_CREATED: { category: "Solicitudes", tone: "purple", icon: "requests", label: "Solicitud creada" },
  REQUEST_UPDATED: { category: "Solicitudes", tone: "purple", icon: "requests", label: "Solicitud actualizada" },
  REQUEST_REPORT_GENERATED: { category: "Solicitudes", tone: "purple", icon: "requests", label: "Reporte generado" },
  INTERNAL_CERTIFICATE_REQUEST_SUBMITTED: { category: "Solicitudes", tone: "purple", icon: "requests", label: "Solicitud interna enviada" },
  INTERNAL_CERTIFICATE_RECIPIENTS_ADDED: { category: "Certificados", tone: "blue", icon: "certificates", label: "Destinatarios agregados" },
  INTERNAL_CERTIFICATE_LAYOUT_UPDATED: { category: "Certificados", tone: "blue", icon: "certificates", label: "Diseño de certificado actualizado" },
  INTERNAL_CERTIFICATE_FOLIOS_ASSIGNED: { category: "Certificados", tone: "blue", icon: "certificates", label: "Folios asignados" },
  CERTIFICATE_GENERATED: {
    category: "Certificados", tone: "blue", icon: "certificates", label: "Certificado generado", heuristic: true,
    many: (n) => `Se generaron ${n} certificados`,
  },
  CERTIFICATE_DELIVERED: {
    category: "Entregas", tone: "green", icon: "requests", label: "Certificado entregado", heuristic: true,
    many: (n) => `Se entregaron ${n} certificados`,
  },
  CERTIFICATE_CANCELLED: { category: "Certificados", tone: "red", icon: "certificates", label: "Certificado dado de baja", critical: true },
  CERTIFICATE_DELETED: { category: "Certificados", tone: "red", icon: "certificates", label: "Certificado eliminado", critical: true },
  CERTIFICATE_REPRINT_OPENED: { category: "Certificados", tone: "blue", icon: "certificates", label: "Reimpresión preparada" },
  CERTIFICATE_BULK_PDFS_SAVED: { category: "Certificados", tone: "blue", icon: "certificates", label: "PDFs de certificados guardados" },
  CERTIFICATE_ZIP_DOWNLOADED: { category: "Certificados", tone: "blue", icon: "certificates", label: "ZIP de certificados descargado" },
  CERTIFICATE_DELIVERY_LIST_OPENED: { category: "Entregas", tone: "green", icon: "requests", label: "Lista de entrega abierta" },
  CERTIFICATE_FOLIOS_RESET: { category: "Certificados", tone: "red", icon: "certificates", label: "Folios reiniciados", critical: true },
  STUDENTS_ADDED_AFTER_CLOSURE: { category: "Certificados", tone: "blue", icon: "certificates", label: "Personas agregadas tras el cierre" },
  TEMPLATE_CREATED: { category: "Plantillas", tone: "sky", icon: "templates", label: "Plantilla creada" },
  TEMPLATE_UPDATED: { category: "Plantillas", tone: "sky", icon: "templates", label: "Plantilla actualizada" },
  CREDENTIAL_TEMPLATE_CREATED: { category: "Credenciales", tone: "sky", icon: "credentials", label: "Plantilla de credencial creada" },
  CREDENTIAL_TEMPLATE_UPDATED: { category: "Credenciales", tone: "sky", icon: "credentials", label: "Plantilla de credencial actualizada" },
  CREDENTIAL_GENERATED: {
    category: "Credenciales", tone: "sky", icon: "credentials", label: "Credencial generada", heuristic: true,
    many: (n) => `Se generaron ${n} credenciales`,
  },
  SIGNER_CREATED: { category: "Firmas", tone: "neutral", icon: "signers", label: "Firma creada" },
  SIGNER_UPDATED: { category: "Firmas", tone: "neutral", icon: "signers", label: "Firma actualizada" },
  SIGNER_IMAGE_UPDATED: { category: "Firmas", tone: "neutral", icon: "signers", label: "Imagen de firma actualizada" },
  BATCH_CREATED: { category: "Producción", tone: "teal", icon: "batches", label: "Lote creado" },
  BATCH_UPDATED: { category: "Producción", tone: "teal", icon: "batches", label: "Lote actualizado" },
  BATCH_INVENTORY_APPLIED: { category: "Producción", tone: "teal", icon: "batches", label: "Lote ingresado a inventario" },
  INVENTORY_MOVEMENT_CREATED: {
    category: "Inventario", tone: "orange", icon: "inventory", label: "Movimiento de inventario", heuristic: true,
    many: (n) => `Se registraron ${n} movimientos de inventario`,
  },
  INVENTORY_ACTIVE_VERIFIED: { category: "Inventario", tone: "orange", icon: "inventory", label: "Inventario verificado" },
  SUPPLY_CREATED: { category: "Insumos", tone: "orange", icon: "supplies", label: "Insumo creado" },
  SUPPLY_UPDATED: { category: "Insumos", tone: "orange", icon: "supplies", label: "Insumo actualizado" },
  SUPPLY_MOVEMENT_CREATED: {
    category: "Insumos", tone: "orange", icon: "supplies", label: "Movimiento de insumo", heuristic: true,
    many: (n) => `Se registraron ${n} movimientos de insumos`,
  },
  DELETE: { category: "Eliminaciones", tone: "red", icon: "logs", label: "Registro eliminado", critical: true },
};

const MODULE_LABELS = {
  requests: "Solicitudes",
  certificates: "Certificados",
  templates: "Plantillas",
  signers: "Firmas",
  batches: "Lotes",
  inventory: "Inventario",
  supplies: "Insumos",
  credentials: "Credenciales",
};

export const ACTIVITY_MODULE_OPTIONS = Object.entries(MODULE_LABELS).map(([value, label]) => ({ value, label }));

export const PERIOD_OPTIONS = [
  { value: "today", label: "Hoy" },
  { value: "yesterday", label: "Ayer" },
  { value: "week", label: "Esta semana" },
  { value: "month", label: "Este mes" },
  { value: "last7", label: "Últimos 7 días" },
  { value: "last30", label: "Últimos 30 días" },
  { value: "all", label: "Todo" },
  { value: "custom", label: "Personalizado" },
];

export const DEFAULT_PERIOD = "last30";

export function getActionLabel(type) {
  return ACTIONS[type]?.label || (type ? String(type) : "Acción registrada");
}

export function getActionOptions(presentTypes = []) {
  const known = Object.keys(ACTIONS);
  const unknown = [...new Set(presentTypes)].filter((type) => type && !ACTIONS[type]).sort();
  return [...known, ...unknown].map((value) => ({ value, label: getActionLabel(value) }));
}

// ---------------------------------------------------------------------------
// Normalización

function text(value, max = MAX_TEXT) {
  if (value === null || value === undefined) return "";
  const result = String(value).replace(/\s+/g, " ").trim();
  return result.length > max ? `${result.slice(0, max - 1)}…` : result;
}

export function foldText(value) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function toMillis(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (typeof value === "object" && typeof value.seconds === "number") return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function declaredQuantity(raw) {
  for (const field of QUANTITY_FIELDS) {
    const value = Number(raw?.[field]);
    if (Number.isInteger(value) && value > 0) return value;
  }
  return null;
}

// Convierte un documento crudo en un registro de lectura. Solo se conservan
// campos de lista blanca; cualquier otro dato del documento se descarta aquí y
// por tanto no puede llegar a la interfaz.
export function normalizeActivityRecord(raw) {
  const type = text(raw?.type, 80);
  const operationField = OPERATION_ID_FIELDS.find((field) => text(raw?.[field]));
  return {
    id: text(raw?.id, 120),
    type,
    module: text(raw?.module, 40),
    title: text(raw?.title),
    description: text(raw?.description, 600),
    referenceType: text(raw?.referenceType, 40),
    referenceId: text(raw?.referenceId, 120),
    requestId: text(raw?.requestId, 120),
    requestFolio: text(raw?.requestFolio, 60),
    certificateId: text(raw?.certificateId, 120),
    certificateFolio: text(raw?.certificateFolio, 60),
    studentName: text(raw?.studentName),
    batchId: text(raw?.batchId, 120),
    batchFolio: text(raw?.batchFolio, 60),
    productId: text(raw?.productId, 120),
    productName: text(raw?.productName),
    campus: text(raw?.campus),
    level: text(raw?.level, 60),
    performedByUid: text(raw?.performedByUid, 120),
    performedByName: text(raw?.performedByName),
    performedByEmail: text(raw?.performedByEmail),
    createdMs: toMillis(raw?.createdAt),
    operationId: operationField ? text(raw[operationField], 120) : "",
    quantity: declaredQuantity(raw),
    failed: raw?.success === false || raw?.status === "failed" || raw?.result === "error" || FAILURE_PATTERN.test(String(raw?.type || "")),
  };
}

// ---------------------------------------------------------------------------
// Identidad del responsable

function actorKey(record) {
  return record.performedByUid || foldText(record.performedByEmail) || "";
}

function buildActor(record) {
  const name = record.performedByName;
  return {
    key: actorKey(record),
    name: name || (actorKey(record) ? "Usuario sin nombre registrado" : "Sin usuario registrado"),
    known: Boolean(actorKey(record) || name),
  };
}

// ---------------------------------------------------------------------------
// Búsqueda y filtros (se aplican a registros individuales, antes de agrupar)

export function buildSearchText(record) {
  return foldText([
    record.title, record.description, record.requestFolio, record.certificateFolio, record.studentName,
    record.batchFolio, record.productName, record.campus, record.level, record.performedByName,
    record.performedByEmail, record.referenceId, getActionLabel(record.type), record.type,
    MODULE_LABELS[record.module] || record.module, ACTIONS[record.type]?.category || "",
  ].join(" "));
}

export function filterRecords(records, { search = "", module = "", type = "", user = "", startMs = null, endMs = null } = {}) {
  const terms = foldText(search).split(/\s+/).filter(Boolean);
  return records.filter((record) => {
    if (module && record.module !== module) return false;
    if (type && record.type !== type) return false;
    if (user && actorKey(record) !== user) return false;
    if (startMs !== null && (record.createdMs === null || record.createdMs < startMs)) return false;
    if (endMs !== null && (record.createdMs === null || record.createdMs > endMs)) return false;
    if (terms.length === 0) return true;
    const haystack = record.searchText ?? buildSearchText(record);
    return terms.every((term) => haystack.includes(term));
  });
}

export function getUserOptions(records) {
  const users = new Map();
  records.forEach((record) => {
    const key = actorKey(record);
    if (key && (!users.has(key) || (!users.get(key) && record.performedByName))) {
      users.set(key, record.performedByName);
    }
  });
  return [...users].map(([value, label], index) => ({ value, label: label || `Usuario sin nombre (${index + 1})` }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
}

// ---------------------------------------------------------------------------
// Periodos

function startOfDay(date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
}

export function resolvePeriod(period, now = new Date(), custom = {}) {
  const today = startOfDay(now);
  // Los periodos que llegan hasta "ahora" usan `endMs: null` (abierto): no hay
  // registros futuros y la consulta resulta estable para la caché.
  switch (period) {
    case "today": return { startMs: today, endMs: startOfDay(now, 1) - 1 };
    case "yesterday": return { startMs: startOfDay(now, -1), endMs: today - 1 };
    case "week": {
      const sinceMonday = (now.getDay() + 6) % 7;
      return { startMs: startOfDay(now, -sinceMonday), endMs: null };
    }
    case "month": return { startMs: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), endMs: null };
    case "last7": return { startMs: startOfDay(now, -6), endMs: null };
    case "all": return { startMs: null, endMs: null };
    case "custom": {
      const from = custom.from ? new Date(`${custom.from}T00:00:00`).getTime() : null;
      const to = custom.to ? new Date(`${custom.to}T23:59:59.999`).getTime() : null;
      return { startMs: Number.isNaN(from) ? null : from, endMs: Number.isNaN(to) ? null : to };
    }
    case "last30":
    default: return { startMs: startOfDay(now, -29), endMs: null };
  }
}

// ---------------------------------------------------------------------------
// Cambios (solo lo que quedó escrito en la descripción original)

// `buildFieldChangeDescription` registra "Campo: 'antes' → 'después'; ...".
// No se reconstruye ningún valor que no esté en el registro.
const CHANGE_PATTERN = /([^;:'→]{1,60}): '([^']{0,120})' → '([^']{0,120})'/g;

export function parseChangeSummary(description) {
  const changes = [];
  const source = String(description || "");
  for (const match of source.matchAll(CHANGE_PATTERN)) {
    const empty = (value) => (value === "(vacío)" || value === "" ? "Sin valor" : value);
    changes.push({ field: match[1].trim(), from: empty(match[2]), to: empty(match[3]) });
    if (changes.length >= 8) break;
  }
  return changes;
}

// ---------------------------------------------------------------------------
// Agrupación

// Identificador por elemento para deduplicar reintentos: dos registros del
// mismo certificado cuentan una sola vez en la cantidad (ambos se conservan).
export function getItemKey(record) {
  if (record.certificateId) return `cid:${record.certificateId}`;
  if (record.certificateFolio) return `folio:${foldText(record.certificateFolio)}`;
  if (record.referenceId && record.referenceType && record.referenceType !== "request") return `ref:${record.referenceType}:${record.referenceId}`;
  return `rec:${record.id}`;
}

function entityKey(record) {
  return record.requestId || record.batchId || "";
}

function compatibilityKey(record) {
  return [
    record.type, actorKey(record), entityKey(record), foldText(record.productName),
    foldText(record.campus), foldText(record.level), record.failed ? "fail" : "ok",
  ].join("|");
}

function isCritical(record) {
  return Boolean(ACTIONS[record.type]?.critical) || record.failed;
}

// Devuelve los grupos de registros (arreglos) y la evidencia que los une.
function clusterRecords(records, { grouped, gapMs, maxSpanMs }) {
  const ordered = [...records].sort((a, b) => (a.createdMs ?? -Infinity) - (b.createdMs ?? -Infinity) || a.id.localeCompare(b.id));
  const clusters = [];
  if (!grouped) {
    ordered.forEach((record) => clusters.push({ records: [record], evidence: "none" }));
    return clusters;
  }

  const byOperation = new Map();
  const openByKey = new Map();
  const lastKeyByScope = new Map();

  ordered.forEach((record) => {
    const actor = actorKey(record);
    if (record.operationId && actor && ACTIONS[record.type] && !isCritical(record)) {
      const key = `op|${record.operationId}|${compatibilityKey(record)}`;
      if (!byOperation.has(key)) {
        const cluster = { records: [], evidence: "operationId" };
        byOperation.set(key, cluster);
        clusters.push(cluster);
      }
      byOperation.get(key).records.push(record);
      return;
    }

    const eligible = ACTIONS[record.type]?.heuristic && !isCritical(record) && actor && entityKey(record) && record.createdMs !== null;
    const scope = `${actor}|${entityKey(record)}`;
    if (!eligible) {
      // Cualquier otra acción del mismo usuario sobre la entidad corta la cadena.
      if (actor && entityKey(record)) lastKeyByScope.set(scope, `single|${record.id}`);
      clusters.push({ records: [record], evidence: "none" });
      return;
    }

    const key = compatibilityKey(record);
    // Otra acción del mismo usuario sobre la misma entidad interrumpe la cadena.
    if (lastKeyByScope.get(scope) !== key) openByKey.delete(key);
    lastKeyByScope.set(scope, key);

    const open = openByKey.get(key);
    const first = open?.records[0].createdMs;
    const last = open?.records[open.records.length - 1].createdMs;
    if (open && record.createdMs - last <= gapMs && record.createdMs - first <= maxSpanMs) {
      open.records.push(record);
      open.evidence = "proximity";
    } else {
      const cluster = { records: [record], evidence: "none" };
      openByKey.set(key, cluster);
      clusters.push(cluster);
    }
  });
  return clusters;
}

function pickEntity(records) {
  const pick = (field) => records.map((record) => record[field]).find(Boolean) || "";
  return {
    requestId: pick("requestId"),
    requestFolio: pick("requestFolio"),
    batchId: pick("batchId"),
    batchFolio: pick("batchFolio"),
    productName: pick("productName"),
    campus: pick("campus"),
    level: pick("level"),
    referenceType: pick("referenceType"),
    referenceId: pick("referenceId"),
  };
}

function buildActivity(cluster) {
  const { records, evidence } = cluster;
  const newest = records[records.length - 1];
  const action = ACTIONS[newest.type];
  const itemKeys = new Set(records.map(getItemKey));
  const everyDeclared = records.every((record) => record.quantity);
  const quantity = records.length === 1
    ? (newest.quantity || null)
    : (everyDeclared ? records.reduce((sum, record) => sum + record.quantity, 0) : itemKeys.size);
  const isGroup = records.length > 1;
  const times = records.map((record) => record.createdMs).filter((value) => value !== null);
  const entity = pickEntity(records);
  const title = isGroup
    ? (action?.many ? action.many(quantity) : `${getActionLabel(newest.type)} · ${quantity} registros`)
    : (newest.title || getActionLabel(newest.type));

  return {
    id: `${isGroup ? "g" : "r"}:${records[0].id}`,
    kind: isGroup ? "group" : "single",
    evidence,
    type: newest.type,
    typeLabel: getActionLabel(newest.type),
    category: action?.category || MODULE_LABELS[newest.module] || "Imprenta",
    tone: action?.tone || "blue",
    icon: action?.icon || "logs",
    critical: isCritical(newest),
    failed: records.some((record) => record.failed),
    title,
    summary: isGroup ? "" : newest.description,
    quantity,
    recordCount: records.length,
    duplicateCount: isGroup && !everyDeclared ? records.length - itemKeys.size : 0,
    actor: buildActor(newest),
    startMs: times.length ? Math.min(...times) : null,
    endMs: times.length ? Math.max(...times) : null,
    entity,
    changes: isGroup ? [] : parseChangeSummary(newest.description),
    records: [...records].reverse(),
  };
}

export function groupActivities(records, { grouped = true, gapMs = GROUP_GAP_MS, maxSpanMs = GROUP_MAX_SPAN_MS } = {}) {
  return clusterRecords(records, { grouped, gapMs, maxSpanMs })
    .map(buildActivity)
    .sort((a, b) => (b.endMs ?? -Infinity) - (a.endMs ?? -Infinity) || b.id.localeCompare(a.id));
}

// ---------------------------------------------------------------------------
// Paginación, métricas y detalle

export function paginateActivities(items, page, pageSize) {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const startIndex = (current - 1) * pageSize;
  const slice = items.slice(startIndex, startIndex + pageSize);
  return {
    items: slice,
    total,
    pages,
    page: current,
    start: total === 0 ? 0 : startIndex + 1,
    end: startIndex + slice.length,
  };
}

export function countDistinctUsers(records) {
  return new Set(records.map(actorKey).filter(Boolean)).size;
}

// Un número solo es "total" cuando el conjunto cargado está completo; si no,
// se marca como cota inferior para no presentar un parcial como definitivo.
export function formatCount(value, exact) {
  if (value === null || value === undefined) return null;
  return exact ? value : `${value}+`;
}

const DETAIL_FIELDS = [
  ["Acción", (record) => getActionLabel(record.type)],
  ["Alumno o destinatario", (record) => record.studentName],
  ["Folio de certificado", (record) => record.certificateFolio],
  ["Solicitud", (record) => record.requestFolio],
  ["Lote", (record) => record.batchFolio],
  ["Producto o insumo", (record) => record.productName],
  ["Plantel", (record) => record.campus],
  ["Nivel", (record) => record.level],
  ["Resultado", (record) => (record.failed ? "Con error" : "Registrado")],
  ["Descripción", (record) => record.description],
];

const TECHNICAL_FIELDS = [
  ["ID del registro", (record) => record.id],
  ["Tipo de evento", (record) => record.type],
  ["Módulo", (record) => record.module],
  ["Referencia", (record) => [record.referenceType, record.referenceId].filter(Boolean).join(" · ")],
  ["Operación", (record) => record.operationId],
  ["Correo", (record) => record.performedByEmail],
];

// Lista blanca de datos visibles al expandir. Los campos técnicos solo se
// incluyen cuando el llamador está autorizado; no existe ruta para exponer
// otros campos del documento, tokens o credenciales.
export function buildRecordDetail(record, { technical = false } = {}) {
  const pick = (definitions) => definitions
    .map(([label, read]) => ({ label, value: read(record) }))
    .filter(({ value }) => value);
  return {
    fields: pick(DETAIL_FIELDS),
    technical: technical ? pick(TECHNICAL_FIELDS) : [],
  };
}

// Entidad relacionada y ruta existente. `null` => sin acceso directo (el
// registro histórico se conserva y la interfaz explica por qué).
export function resolveEntityTarget(activity, { isAdmin = false } = {}) {
  const { entity } = activity;
  if (entity.requestId) return { section: "requests", id: entity.requestId, label: "Ver solicitud" };
  if (entity.batchId || entity.referenceType === "batch") return { section: "batches", id: entity.batchId || entity.referenceId, label: "Ver lote" };
  if (entity.referenceType === "supply") return { section: "supplies", id: entity.referenceId, name: entity.productName, label: "Ver insumo" };
  if (entity.referenceType === "inventory" || entity.referenceType === "inventoryMovement") return { section: "inventory", id: entity.referenceId, label: "Ver inventario" };
  if (entity.referenceType === "credential" || entity.referenceType === "credential-template") return { section: "credentials", id: entity.referenceId, label: "Ver credencial" };
  if (isAdmin && entity.referenceType === "template") return { section: "templates", id: entity.referenceId, label: "Ver plantilla" };
  if (isAdmin && (entity.referenceType === "signer" || entity.referenceType === "certificateSigners")) return { section: "signers", id: entity.referenceId, label: "Ver firmante" };
  return null;
}
