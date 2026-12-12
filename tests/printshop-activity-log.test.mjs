import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GROUP_GAP_MS,
  buildRecordDetail,
  countDistinctUsers,
  filterRecords,
  formatCount,
  groupActivities,
  normalizeActivityRecord,
  paginateActivities,
  parseChangeSummary,
  resolveEntityTarget,
  resolvePeriod,
} from "../src/utils/printshopActivityLog.js";

const BASE = Date.parse("2026-03-10T15:00:00Z");

function log(id, overrides = {}) {
  return normalizeActivityRecord({
    id,
    type: "CERTIFICATE_GENERATED",
    module: "certificates",
    title: "Certificado individual generado",
    description: "Se generó un certificado.",
    requestId: "req-1",
    requestFolio: "CERT-2026-AAAA",
    certificateId: `cert-${id}`,
    certificateFolio: `F-${id}`,
    studentName: `Alumno ${id}`,
    productName: "Certificado A1 Journey",
    campus: "Online",
    level: "A1",
    performedByUid: "u1",
    performedByName: "Ana Pérez",
    performedByEmail: "ana@example.com",
    createdAt: new Date(BASE),
    ...overrides,
  });
}

function burst(count, { start = BASE, step = 2000, ...overrides } = {}) {
  return Array.from({ length: count }, (_, index) => log(`b${index}-${overrides.tag || ""}`, {
    createdAt: new Date(start + index * step),
    ...overrides,
  }));
}

describe("bitácora: agrupación de certificados", () => {
  it("resume una generación masiva de 11 certificados en una actividad", () => {
    const [activity, ...rest] = groupActivities(burst(11));
    assert.equal(rest.length, 0);
    assert.equal(activity.kind, "group");
    assert.equal(activity.quantity, 11);
    assert.equal(activity.title, "Se generaron 11 certificados");
    assert.equal(activity.records.length, 11);
    assert.equal(activity.entity.requestFolio, "CERT-2026-AAAA");
    assert.equal(activity.evidence, "proximity");
  });

  it("escala a cientos de certificados sin perder registros", () => {
    const records = burst(300, { step: 500 });
    const [activity] = groupActivities(records);
    assert.equal(activity.quantity, 300);
    assert.equal(new Set(activity.records.map((record) => record.id)).size, 300);
  });

  it("no agrupa si se desactiva Agrupar repetidas", () => {
    const activities = groupActivities(burst(5), { grouped: false });
    assert.equal(activities.length, 5);
    assert.ok(activities.every((activity) => activity.kind === "single"));
  });

  it("deduplica reintentos por certificado conservando los originales", () => {
    const records = [...burst(4), log("retry", { certificateId: "cert-b0-", createdAt: new Date(BASE + 9000) })];
    const [activity] = groupActivities(records);
    assert.equal(activity.recordCount, 5);
    assert.equal(activity.quantity, 4);
    assert.equal(activity.duplicateCount, 1);
    assert.equal(activity.records.length, 5);
  });

  it("separa eventos realizados en momentos distintos", () => {
    const later = burst(3, { start: BASE + GROUP_GAP_MS * 10, tag: "later" });
    const activities = groupActivities([...burst(3), ...later]);
    assert.equal(activities.length, 2);
    assert.deepEqual(activities.map((activity) => activity.quantity), [3, 3]);
  });

  it("no encadena indefinidamente: respeta el span máximo", () => {
    const long = burst(50, { step: 60 * 1000 });
    const activities = groupActivities(long);
    assert.ok(activities.length > 1);
  });
});

describe("bitácora: conservadurismo", () => {
  it("no agrupa usuarios, solicitudes ni resultados distintos", () => {
    const records = [
      ...burst(2, { tag: "a" }),
      ...burst(2, { tag: "b", performedByUid: "u2", performedByName: "Luis" }),
      ...burst(2, { tag: "c", requestId: "req-2", requestFolio: "CERT-2026-BBBB" }),
      ...burst(2, { tag: "d", level: "B2", start: BASE + 5000 }),
    ];
    const activities = groupActivities(records);
    assert.equal(activities.length, 4);
    assert.ok(activities.every((activity) => activity.quantity === 2));
  });

  it("mantiene visibles individualmente bajas, eliminaciones y fallos", () => {
    const cancelled = burst(3, { tag: "x", type: "CERTIFICATE_CANCELLED" });
    const failed = burst(3, { tag: "y", type: "CERTIFICATE_GENERATION_FAILED" });
    const activities = groupActivities([...cancelled, ...failed]);
    assert.equal(activities.length, 6);
    assert.ok(activities.every((activity) => activity.kind === "single" && activity.critical));
  });

  it("no mezcla generación con baja sobre la misma solicitud", () => {
    const records = [...burst(3), log("cancel", { type: "CERTIFICATE_CANCELLED", createdAt: new Date(BASE + 6000) })];
    const activities = groupActivities(records);
    assert.equal(activities.length, 2);
  });

  it("una acción intercalada del mismo usuario interrumpe la cadena", () => {
    const records = [
      log("1", { createdAt: new Date(BASE) }),
      log("2", { createdAt: new Date(BASE + 1000) }),
      log("zip", { type: "CERTIFICATE_ZIP_DOWNLOADED", createdAt: new Date(BASE + 1500) }),
      log("3", { createdAt: new Date(BASE + 2000) }),
    ];
    const activities = groupActivities(records);
    assert.equal(activities.length, 3);
  });

  it("registros sin usuario, sin entidad o sin fecha permanecen separados", () => {
    const noUser = burst(3, { tag: "nu", performedByUid: "", performedByName: "", performedByEmail: "" });
    const noEntity = burst(3, { tag: "ne", requestId: "", requestFolio: "" });
    const noDate = [log("d1", { createdAt: null }), log("d2", { createdAt: null })];
    const activities = groupActivities([...noUser, ...noEntity, ...noDate]);
    assert.equal(activities.length, 8);
    assert.equal(activities.find((activity) => activity.id.endsWith("b0-nu")).actor.name, "Sin usuario registrado");
  });

  it("tipos desconocidos nunca se agrupan por proximidad", () => {
    const unknown = burst(4, { type: "TIPO_FUTURO" });
    assert.equal(groupActivities(unknown).length, 4);
  });
});

describe("bitácora: identificador de operación", () => {
  it("agrupa por operationId aunque superen la ventana temporal", () => {
    const records = [
      log("1", { operationId: "op-9", createdAt: new Date(BASE) }),
      log("2", { operationId: "op-9", createdAt: new Date(BASE + GROUP_GAP_MS * 20) }),
    ];
    const [activity] = groupActivities(records);
    assert.equal(activity.recordCount, 2);
    assert.equal(activity.evidence, "operationId");
  });

  it("operationId no cruza usuarios ni tipos", () => {
    const records = [
      log("1", { operationId: "op-9" }),
      log("2", { operationId: "op-9", performedByUid: "u2", performedByName: "Luis" }),
      log("3", { operationId: "op-9", type: "CERTIFICATE_DELIVERED" }),
    ];
    assert.equal(groupActivities(records).length, 3);
  });

  it("usa la cantidad declarada cuando todos los registros la incluyen", () => {
    const records = [log("1", { operationId: "op-1", quantity: 10 }), log("2", { operationId: "op-1", quantity: 5 })];
    assert.equal(groupActivities(records)[0].quantity, 15);
  });
});

describe("bitácora: filtros, búsqueda y contadores", () => {
  const dataset = [
    ...burst(4, { tag: "p" }),
    log("otro", { performedByUid: "u2", performedByName: "Luis Ñandú", studentName: "María Núñez", type: "REQUEST_UPDATED", module: "requests" }),
  ];

  it("busca dentro de registros contenidos en un grupo, sin acentos ni mayúsculas", () => {
    const matches = filterRecords(dataset, { search: "ALUMNO b2" });
    assert.equal(matches.length, 1);
    assert.equal(filterRecords(dataset, { search: "maria nunez" }).length, 1);
    assert.equal(filterRecords(dataset, { search: "luis nandu" }).length, 1);
  });

  it("filtra por usuario, acción, módulo y periodo antes de agrupar", () => {
    assert.equal(filterRecords(dataset, { user: "u2" }).length, 1);
    assert.equal(filterRecords(dataset, { type: "CERTIFICATE_GENERATED" }).length, 4);
    assert.equal(filterRecords(dataset, { module: "requests" }).length, 1);
    assert.equal(filterRecords(dataset, { startMs: BASE + 3000 }).length, 2);
    assert.equal(filterRecords(dataset, { endMs: BASE + 1000 }).length, 2);
  });

  it("cuenta usuarios distintos y marca cotas parciales", () => {
    assert.equal(countDistinctUsers(dataset), 2);
    assert.equal(formatCount(12, true), 12);
    assert.equal(formatCount(12, false), "12+");
    assert.equal(formatCount(null, true), null);
  });

  it("agrupar conserva el total de registros filtrados", () => {
    const filtered = filterRecords(dataset, { type: "CERTIFICATE_GENERATED" });
    const activities = groupActivities(filtered);
    assert.equal(activities.reduce((sum, activity) => sum + activity.recordCount, 0), filtered.length);
  });
});

describe("bitácora: paginación", () => {
  it("pagina actividades agrupadas, no registros", () => {
    const activities = groupActivities([...burst(40, { tag: "a" }), log("solo", { requestId: "req-9", createdAt: new Date(BASE + 3_600_000) })]);
    const page = paginateActivities(activities, 1, 1);
    assert.equal(page.total, 2);
    assert.equal(page.pages, 2);
    assert.equal(page.items[0].kind, "single");
    assert.equal(paginateActivities(activities, 9, 1).page, 2);
  });

  it("sin agrupar, la paginación corresponde a registros individuales", () => {
    const activities = groupActivities(burst(25), { grouped: false });
    const page = paginateActivities(activities, 2, 10);
    assert.equal(page.total, 25);
    assert.equal(page.start, 11);
    assert.equal(page.end, 20);
  });

  it("devuelve una página vacía válida", () => {
    const page = paginateActivities([], 1, 10);
    assert.deepEqual([page.total, page.start, page.end, page.pages], [0, 0, 0, 1]);
  });
});

describe("bitácora: cambios, detalle y permisos", () => {
  it("lee solo los cambios escritos en el registro original", () => {
    const changes = parseChangeSummary("Estado: 'Solicitud recibida' → 'En producción'; Prioridad: '(vacío)' → 'Urgente'");
    assert.deepEqual(changes, [
      { field: "Estado", from: "Solicitud recibida", to: "En producción" },
      { field: "Prioridad", from: "Sin valor", to: "Urgente" },
    ]);
    assert.deepEqual(parseChangeSummary("Se actualizó la solicitud."), []);
  });

  it("el detalle usa lista blanca y oculta lo técnico sin autorización", () => {
    const record = normalizeActivityRecord({
      id: "x", type: "CERTIFICATE_GENERATED", studentName: "Ana", validationCode: "VAL-1",
      performedByEmail: "a@x.com", token: "SECRETO", apiKey: "SECRETO", password: "SECRETO",
    });
    const plain = JSON.stringify(buildRecordDetail(record));
    assert.ok(!plain.includes("SECRETO") && !plain.includes("VAL-1") && !plain.includes("a@x.com"));
    const technical = JSON.stringify(buildRecordDetail(record, { technical: true }));
    assert.ok(!technical.includes("VAL-1") && technical.includes("a@x.com"));
    assert.ok(!technical.includes("SECRETO"));
  });

  it("la entidad relacionada respeta permisos y deja fallback", () => {
    const [request] = groupActivities([log("1")]);
    assert.equal(resolveEntityTarget(request).section, "requests");
    const [template] = groupActivities([log("2", { type: "TEMPLATE_UPDATED", requestId: "", referenceType: "template", referenceId: "t1" })]);
    assert.equal(resolveEntityTarget(template, { isAdmin: false }), null);
    assert.equal(resolveEntityTarget(template, { isAdmin: true }).section, "templates");
  });
});

describe("bitácora: integridad y periodos", () => {
  it("no muta los registros de entrada", () => {
    const records = burst(6);
    const snapshot = JSON.stringify(records);
    groupActivities(records);
    filterRecords(records, { search: "alumno" });
    assert.equal(JSON.stringify(records), snapshot);
  });

  it("es determinista sin importar el orden de entrada", () => {
    const records = burst(8);
    const forward = groupActivities(records).map((activity) => [activity.id, activity.recordCount]);
    const backward = groupActivities([...records].reverse()).map((activity) => [activity.id, activity.recordCount]);
    assert.deepEqual(forward, backward);
  });

  it("resuelve los periodos con límites de día", () => {
    const now = new Date(2026, 2, 11, 10, 30); // miércoles
    const today = resolvePeriod("today", now);
    assert.equal(new Date(today.startMs).getHours(), 0);
    assert.equal(resolvePeriod("yesterday", now).endMs, today.startMs - 1);
    assert.equal(new Date(resolvePeriod("week", now).startMs).getDay(), 1);
    assert.equal(new Date(resolvePeriod("month", now).startMs).getDate(), 1);
    assert.equal(resolvePeriod("all", now).startMs, null);
    const last30 = new Date(resolvePeriod("last30", now).startMs);
    assert.deepEqual([last30.getMonth(), last30.getDate(), last30.getHours()], [1, 10, 0]);
    assert.equal(resolvePeriod("last30", now).endMs, null);
    const custom = resolvePeriod("custom", now, { from: "2026-03-01", to: "2026-03-02" });
    assert.ok(custom.endMs > custom.startMs);
  });
});
