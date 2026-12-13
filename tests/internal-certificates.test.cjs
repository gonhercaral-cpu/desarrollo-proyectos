const assert = require("node:assert/strict");
const test = require("node:test");
const { Firestore, FieldValue, Timestamp } = require("../functions/node_modules/@google-cloud/firestore");
const internal = require("../functions/internalCertificates");
const publicPrintRequest = require("../functions/publicPrintRequest");

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).toString("base64")}`;

function draft(overrides = {}) {
  return {
    id: "draft-2026-fin-de-ano",
    title: "Reconocimientos docentes de fin de año 2026",
    requesterName: "Dirección Académica",
    requestDate: "2026-12-05",
    issueDate: "2026-12-18",
    dueDate: "2026-12-16",
    priority: "Alta",
    notes: "",
    campus: "Plaza Estrella",
    department: "Dirección",
    groups: [
      {
        id: "g1",
        templateId: "tpl-heartbreaker",
        issueDate: "2026-12-18",
        deliveryType: "Impreso",
        fields: { program: "", level: "", title: "" },
        signatures: { principalSignature: { mode: "registered", signerId: "signer-1" } },
        recipients: [
          { id: "r1", name: "  María   Hernández  López ", fields: {} },
          { id: "r2", name: "Juan Carlos Martínez", issueDate: "2026-12-20", fields: { title: "Mejor maestro" } },
        ],
        allowDuplicateNames: false,
      },
    ],
    ...overrides,
  };
}

test("sanitizeDraft solo recorta/colapsa espacios y conserva acentos y mayúsculas", () => {
  const clean = internal.sanitizeDraft(draft(), { strict: true });
  assert.equal(clean.groups[0].recipients[0].name, "María Hernández López");
  assert.equal(clean.groups[0].recipients[1].issueDate, "2026-12-20");
  assert.equal(clean.groups[0].issueDate, "2026-12-18");
});

test("sanitizeDraft hereda la fecha general en grupos sin fecha y valida calendario sin zona horaria", () => {
  const source = draft();
  delete source.groups[0].issueDate;
  assert.equal(internal.sanitizeDraft(source, { strict: true }).groups[0].issueDate, "2026-12-18");
  const invalidDate = draft({ issueDate: "2026-02-30" });
  assert.throws(() => internal.sanitizeDraft(invalidDate, { strict: true }), /inválida/);
});

test("sanitizeDraft estricto rechaza duplicados salvo confirmación explícita", () => {
  const source = draft();
  source.groups[0].recipients.push({ id: "r3", name: "maria hernandez lopez", fields: {} });
  assert.throws(() => internal.sanitizeDraft(source, { strict: true }), /duplicado/);
  source.groups[0].allowDuplicateNames = true;
  assert.equal(internal.sanitizeDraft(source, { strict: true }).groups[0].recipients.length, 3);
});

test("sanitizeDraft de borrador tolera datos incompletos pero estricto exige grupos y destinatarios", () => {
  const empty = { id: "borrador-vacio", groups: [{ id: "g1", recipients: [] }] };
  assert.doesNotThrow(() => internal.sanitizeDraft(empty));
  assert.throws(() => internal.sanitizeDraft(empty, { strict: true }));
});

test("sanitizeDraft limita grupos, destinatarios y modos de firma", () => {
  const many = draft();
  many.groups[0].recipients = Array.from({ length: internal.MAX_RECIPIENTS_PER_GROUP + 1 }, (_, index) => ({ id: `r${index}`, name: `Persona ${index}` }));
  assert.throws(() => internal.sanitizeDraft(many, { strict: true }), /máximo/i);
  const badMode = draft();
  badMode.groups[0].signatures.principalSignature = { mode: "hack" };
  assert.throws(() => internal.sanitizeDraft(badMode, { strict: true }), /modo de firma/);
  const badPath = draft();
  badPath.groups[0].signatures.principalSignature = { mode: "custom", name: "X", imageStoragePath: "printshop/signatures/principals/x/y.png" };
  assert.throws(() => internal.sanitizeDraft(badPath, { strict: true }), /ruta de firma/);
});

test("parseImageDataUrl acepta PNG real y rechaza SVG, contenido falso y tamaño excesivo", () => {
  assert.equal(internal.parseImageDataUrl(PNG).contentType, "image/png");
  assert.throws(() => internal.parseImageDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), /PNG, JPEG o WebP/);
  assert.throws(() => internal.parseImageDataUrl(`data:image/png;base64,${Buffer.from("no-es-png").toString("base64")}`), /no es válido/);
  const huge = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(2 * 1024 * 1024)]);
  assert.throws(() => internal.parseImageDataUrl(`data:image/png;base64,${huge.toString("base64")}`), /2 MB/);
});

test("los identificadores son determinísticos por usuario y borrador (idempotencia)", () => {
  assert.equal(internal.internalRequestId("u1", "d1"), internal.internalRequestId("u1", "d1"));
  assert.notEqual(internal.internalRequestId("u1", "d1"), internal.internalRequestId("u2", "d1"));
  const requestId = internal.internalRequestId("u1", "d1");
  assert.equal(internal.studentIdFor(requestId, "g1", "r1"), internal.studentIdFor(requestId, "g1", "r1"));
  assert.notEqual(internal.studentIdFor(requestId, "g1", "r1"), internal.studentIdFor(requestId, "g2", "r1"));
  assert.match(internal.internalRequestFolio(requestId, "2026-12-05"), /^IMP-INT-2026-[0-9A-F]{10}$/);
});

test("visibilidad: ausencia de publicAvailable conserva elegibilidad legado; false explícito la quita", () => {
  assert.equal(internal.isTemplatePubliclyAvailable({ active: true }), true);
  assert.equal(internal.isTemplatePubliclyAvailable({ active: true, publicAvailable: true }), true);
  assert.equal(internal.isTemplatePubliclyAvailable({ active: true, publicAvailable: false }), false);
  assert.equal(internal.isTemplatePubliclyAvailable({ active: false }), false);
  assert.equal(internal.isTemplateInternallyAvailable({ active: true }), true);
  assert.equal(internal.isTemplateInternallyAvailable({ active: true, internalAvailable: false }), false);
  assert.equal(internal.isTemplateInternallyAvailable({ active: false, internalAvailable: true }), false);
  assert.equal(internal.isTemplateInternallyAvailable({ active: true, deleted: true }), false);
});

test("la selección pública nunca elige una plantilla con publicAvailable=false", () => {
  const base = { active: true, audience: "Adultos", certificateType: "Certificado", level: "A1", programName: "Journey" };
  const request = { requestType: "Certificado", level: "A1", courseLevel: "A1 Journey", courseProgramName: "Journey", courseAudience: "Adultos" };
  const selected = publicPrintRequest.selectPublicCertificateTemplate([
    { ...base, id: "interna", name: "Interna", publicAvailable: false },
    { ...base, id: "legado", name: "Legado" },
  ], request, {});
  assert.equal(selected.id, "legado");
  assert.throws(() => publicPrintRequest.selectPublicCertificateTemplate([
    { ...base, id: "interna", name: "Interna", publicAvailable: false },
  ], request, {}), /No hay una plantilla activa/);
});

test("los slots de firma incluyen principal/teacher y los dinámicos de la plantilla", () => {
  const slots = internal.getTemplateSignatureSlots({ positions: { directorSignature: {}, fullName: {} } });
  assert.deepEqual(slots.sort(), ["directorSignature", "principalSignature", "teacherSignature"]);
});

// ---------------------------------------------------------------------------
// Integración (requiere emulador de Firestore): idempotencia de envío y folios.
// ---------------------------------------------------------------------------
const integrationTest = process.env.FIRESTORE_EMULATOR_HOST ? test : test.skip;

integrationTest("el envío, la asignación de folios y la corrección del diseño son idempotentes", async () => {
  const db = new Firestore({ projectId: `internal-cert-${Date.now()}` });
  const logger = { info() {}, error() {}, warn() {} };
  const storedFiles = new Map();
  const bucket = {
    file: (path) => ({
      save: async (buffer) => storedFiles.set(path, buffer),
      exists: async () => [storedFiles.has(path)],
      download: async () => [storedFiles.get(path)],
      getMetadata: async () => [{ contentType: "image/png" }],
    }),
  };
  const adminProfile = { uid: "admin-user", name: "Admin", email: "admin@example.com" };
  await db.collection("users").doc("admin-user").set({ active: true, role: "admin", department: "Imprenta", email: "admin@example.com", name: "Admin" });
  await db.collection("certificateTemplates").doc("tpl-heartbreaker").set({
    name: "Heartbreaker", level: "No aplica", programName: "Reconocimiento", audience: "Otro", certificateType: "Certificado",
    active: true, publicAvailable: false, internalAvailable: true, positions: { principalSignature: { x: 24, y: 71, width: 25, height: 12.5, active: true } },
    templateImageDataUrl: PNG, storagePath: "", sheet: { format: "a4", orientation: "landscape" },
  });
  await db.collection("certificateTemplates").doc("tpl-solo-publica").set({ name: "Pública", active: true, internalAvailable: false });
  await db.collection("certificateSigners").doc("signer-1").set({
    name: "Dirección Académica", position: "Directora", active: true, signatureDataUrl: PNG, type: "Principal",
  });
  const handlers = internal.createInternalCertificateHandlers({
    db, FieldValue, Timestamp, bucket, logger,
    assertAdmin: async () => adminProfile,
    createAssignedPrintRequest: async (database, payload, options) => {
      const ref = database.collection("printRequests").doc(options.requestId);
      return database.runTransaction(async (transaction) => {
        const existing = await transaction.get(ref);
        if (existing.exists) return { requestId: ref.id, requestData: existing.data(), duplicate: true };
        transaction.create(ref, { ...payload, assignedUserId: "admin-user", supportUserId: "admin-user", createdAt: new Date() });
        options.writeRelatedDocuments(transaction);
        return { requestId: ref.id, requestData: payload };
      });
    },
  });
  const auth = { uid: "admin-user" };

  const attempts = await Promise.all([1, 2].map(() => handlers.submit({ auth, data: { draft: draft() } })));
  const [first, second] = attempts.sort((a, b) => Number(a.duplicate) - Number(b.duplicate));
  assert.equal(first.requestId, second.requestId);
  assert.equal(second.duplicate, true);
  assert.equal(first.documentCount, 2);
  assert.equal((await db.collection("printRequests").where("internalCertificateRequest", "==", true).get()).size, 1);
  const groups = await db.collection("printRequests").doc(first.requestId).collection("certificateGroups").get();
  assert.equal(groups.size, 1);
  assert.equal(groups.docs[0].data().signatures.principalSignature.name, "Dirección Académica");
  assert.equal(groups.docs[0].data().template.sheet.orientation, "landscape");

  const solicitud = (await db.collection("printRequests").doc(first.requestId).get()).data();
  assert.equal(solicitud.students.every((student) => student.groupId === "g1" && !student.certificateFolio), true);
  assert.equal(solicitud.publicTrackingEnabled, false);

  await assert.rejects(
    handlers.submit({ auth, data: { draft: draft({ id: "otro-borrador-1", groups: [{ ...draft().groups[0], templateId: "tpl-solo-publica" }] }) } }),
    /no está disponible para solicitudes internas/
  );

  const run1 = await handlers.generateFolios({ auth, data: { requestId: first.requestId } });
  const run2 = await handlers.generateFolios({ auth, data: { requestId: first.requestId } });
  assert.equal(run1.assigned.length, 2);
  assert.equal(run2.assigned.length, 0);
  assert.equal(run2.alreadyAssigned, 2);
  const folios = run1.assigned.map((item) => item.folio);
  assert.equal(new Set(folios).size, 2);
  assert.equal((await db.collection("generatedCertificates").where("requestId", "==", first.requestId).get()).size, 2);
  assert.equal((await db.collection("certificateFolioReservations").where("requestId", "==", first.requestId).get()).size, 2);

  const requestRef = db.collection("printRequests").doc(first.requestId);
  const group = groups.docs[0];
  const correction = { requestId: first.requestId, groupId: group.id };
  const before = (await requestRef.get()).data();
  const templateRef = db.collection("certificateTemplates").doc("tpl-heartbreaker");
  await templateRef.update({ "positions.principalSignature.y": 60, name: "Plantilla editada" });

  await assert.rejects(handlers.refreshGroupLayout({ data: correction }), { code: "unauthenticated" });
  await db.collection("users").doc("unassigned").set({ role: "collaborator", active: true, department: "Imprenta" });
  await assert.rejects(
    handlers.refreshGroupLayout({ auth: { uid: "unassigned" }, data: correction }),
    { code: "permission-denied" }
  );
  assert.equal((await group.ref.get()).data().template.positions.principalSignature.y, 71);

  const refreshes = await Promise.all([1, 2].map(() => handlers.refreshGroupLayout({ auth, data: correction })));
  assert.deepEqual(refreshes.map(({ revision }) => revision), [1, 1]);
  assert.equal(refreshes.filter(({ changed }) => changed).length, 1);
  const revised = (await group.ref.get()).data();
  assert.equal(revised.template.positions.principalSignature.y, 60);
  assert.equal(revised.template.name, "Heartbreaker");
  assert.deepEqual(revised.signatures, group.data().signatures);
  assert.equal(revised.issueDate, group.data().issueDate);
  const archive = await group.ref.collection("layoutRevisions").get();
  assert.equal(archive.size, 1);
  assert.deepEqual(archive.docs[0].data(), group.data());
  assert.deepEqual((await requestRef.get()).data().students, before.students);
  assert.equal((await requestRef.get()).data().certificateFolioSequence, before.certificateFolioSequence);

  await requestRef.update({ status: "Entregada" });
  await assert.rejects(handlers.refreshGroupLayout({ auth, data: correction }), { code: "failed-precondition" });

  const addition = {
    ...correction, operationId: "pedir-documentos-omitidos",
    recipients: [
      { id: "omitida", name: "María Faltante", deliveryType: "Digital" },
      { id: "omitido", name: "Juan Faltante", deliveryType: "Impreso" },
    ],
  };
  await assert.rejects(handlers.addRecipients({ auth: { uid: "unassigned" }, data: addition }), { code: "permission-denied" });
  const added = await Promise.all([1, 2].map(() => handlers.addRecipients({ auth, data: addition })));
  assert.deepEqual(added[0], added[1]);
  const appended = (await requestRef.get()).data();
  assert.deepEqual(appended.students.slice(0, before.students.length), before.students);
  assert.equal(appended.status, "Entregada");
  assert.equal(appended.requestedQuantity, 4);
  assert.equal(appended.digitalQuantity, before.digitalQuantity + 1);
  assert.equal(appended.internalCertificateSummary.groups[0].recipientCount, 4);
  assert.deepEqual((await group.ref.get()).data(), revised);
  assert.ok(appended.students.slice(2).every((student) => student.groupId === group.id && !student.certificateFolio));
  const individual = await handlers.generateFolios({ auth, data: { requestId: requestRef.id, studentIds: [added[0].studentIds[0]] } });
  assert.equal(individual.assigned.length, 1);
  assert.equal(individual.assigned[0].studentId, added[0].studentIds[0]);
  assert.equal((await requestRef.get()).data().students.find((student) => student.id === added[0].studentIds[1]).certificateFolio, "");
  await assert.rejects(handlers.addRecipients({
    auth, data: { ...addition, operationId: "otra-operacion" },
  }), (error) => error.code === "failed-precondition" && error.details.duplicateName);

});

integrationTest("la categoría reception_manager filtra el slot, congela el snapshot y no frena los folios", async () => {
  const PNG_ALTERADA = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]).toString("base64")}`;
  const db = new Firestore({ projectId: `internal-cert-reception-${Date.now()}` });
  const logger = { info() {}, error() {}, warn() {} };
  const storedFiles = new Map();
  const bucket = {
    file: (path) => ({
      save: async (buffer) => storedFiles.set(path, buffer),
      exists: async () => [storedFiles.has(path)],
      download: async () => [storedFiles.get(path)],
      getMetadata: async () => [{ contentType: "image/png" }],
    }),
  };
  const adminProfile = { uid: "admin-user", name: "Admin", email: "admin@example.com" };
  await db.collection("users").doc("admin-user").set({ active: true, role: "admin", department: "Imprenta", email: "admin@example.com", name: "Admin" });
  await db.collection("certificateTemplates").doc("tpl-recepcion").set({
    name: "Recepción", level: "No aplica", programName: "Reconocimiento", audience: "Otro", certificateType: "Certificado",
    active: true, publicAvailable: false, internalAvailable: true,
    positions: {
      principalSignature: { x: 24, y: 71, width: 25, height: 12.5, active: true },
      teacherSignature: { x: 60, y: 71, width: 25, height: 12.5, active: true },
    },
    signatureSlotCategories: { teacherSignature: "reception_manager" },
    templateImageDataUrl: PNG, storagePath: "", sheet: { format: "a4", orientation: "landscape" },
  });
  // El campo actual de Firestore es `role`; no hay `position` para comprobar que se usa primero.
  const signers = {
    "rec-1": { name: "Ana Recepción", role: "Encargado de recepción", type: "reception_manager", active: true, signatureDataUrl: PNG },
    "rec-inactiva": { name: "Rosa Inactiva", role: "Encargado de recepción", type: "reception_manager", active: false, signatureDataUrl: PNG },
    "teacher-1": { name: "Tomás Docente", role: "Teacher", type: "Teacher", active: true, signatureDataUrl: PNG },
    "principal-1": { name: "Paula Directora", role: "Principal", type: "Principal", active: true, signatureDataUrl: PNG },
  };
  await Promise.all(Object.entries(signers).map(([id, data]) => db.collection("certificateSigners").doc(id).set(data)));

  const handlers = internal.createInternalCertificateHandlers({
    db, FieldValue, Timestamp, bucket, logger,
    assertAdmin: async () => adminProfile,
    createAssignedPrintRequest: async (database, payload, options) => {
      const ref = database.collection("printRequests").doc(options.requestId);
      return database.runTransaction(async (transaction) => {
        const existing = await transaction.get(ref);
        if (existing.exists) return { requestId: ref.id, requestData: existing.data(), duplicate: true };
        transaction.create(ref, { ...payload, assignedUserId: "admin-user", supportUserId: "admin-user", createdAt: new Date() });
        options.writeRelatedDocuments(transaction);
        return { requestId: ref.id, requestData: payload };
      });
    },
  });
  const auth = { uid: "admin-user" };
  const withSigners = (id, signatures) => draft({
    id,
    groups: [{ ...draft().groups[0], templateId: "tpl-recepcion", signatures }],
  });

  // Otra categoría o firmante inactivo en el slot configurado: rechazado sin crear solicitud.
  await assert.rejects(
    handlers.submit({ auth, data: { draft: withSigners("borrador-rechazo-docente", { teacherSignature: { mode: "registered", signerId: "teacher-1" } }) } }),
    /exige un firmante de la categoría configurada/
  );
  await assert.rejects(
    handlers.submit({ auth, data: { draft: withSigners("borrador-rechazo-principal", { teacherSignature: { mode: "registered", signerId: "principal-1" } }) } }),
    /exige un firmante de la categoría configurada/
  );
  await assert.rejects(
    handlers.submit({ auth, data: { draft: withSigners("borrador-rechazo-inactiva", { teacherSignature: { mode: "registered", signerId: "rec-inactiva" } }) } }),
    /no existe o no está activa/
  );
  assert.equal((await db.collection("printRequests").where("internalCertificateRequest", "==", true).get()).size, 0);

  const defaultTemplateRef = db.collection("certificateTemplates").doc("tpl-default-recepcion");
  const originalTemplate = (await db.collection("certificateTemplates").doc("tpl-recepcion").get()).data();
  await defaultTemplateRef.set({ ...originalTemplate, signatureSlotCategories: { principalSignature: "reception_manager" } });
  await db.collection("certificateSigners").doc("rec-1").update({ campus: "Plaza Estrella" });
  await db.collection("certificateSigners").doc("rec-2").set({ ...signers["rec-1"], name: "Otra sucursal", campus: "Centro" });

  const withDefault = (id, campus, signatures) => draft({
    id,
    campus,
    groups: [{ ...draft().groups[0], templateId: defaultTemplateRef.id, signatures }],
  });
  const defaultSignature = { principalSignature: { mode: "default" }, teacherSignature: { mode: "none" } };
  await assert.rejects(
    handlers.submit({ auth, data: { draft: withDefault("default-ambiguo", "", defaultSignature) } }),
    /No se pudo determinar la firma.*Encargado de recepción/
  );
  const defaultRequest = await handlers.submit({
    auth, data: { draft: withDefault("default-por-plantel", "Plaza Estrella", defaultSignature) },
  });
  const defaultGroup = db.collection("printRequests").doc(defaultRequest.requestId).collection("certificateGroups").doc("g1");
  const defaultSnapshot = (await defaultGroup.get()).data();
  const reception = defaultSnapshot.signatures.principalSignature;
  assert.equal(reception.mode, "registered");
  assert.equal(reception.signerId, "rec-1");
  assert.equal(reception.name, "Ana Recepción");
  assert.equal(reception.role, "Encargado de recepción");
  assert.equal(Buffer.from(storedFiles.get(reception.signatureStoragePath)).toString("base64"), PNG.split(",")[1]);
  assert.equal(defaultSnapshot.signatures.teacherSignature.mode, "none");

  // Simula una solicitud ya emitida con el default anterior y conserva sus folios al corregirla.
  const defaultFolios = await handlers.generateFolios({ auth, data: { requestId: defaultRequest.requestId } });
  await defaultGroup.update({ "signatures.principalSignature": { mode: "default" } });
  const refreshedDefault = await handlers.refreshGroupLayout({ auth, data: { requestId: defaultRequest.requestId, groupId: "g1" } });
  assert.equal(refreshedDefault.changed, true);
  assert.equal(refreshedDefault.revision, 1);
  assert.deepEqual((await defaultGroup.get()).data().signatures.principalSignature, reception);
  assert.equal((await defaultGroup.collection("layoutRevisions").doc("0").get()).data().signatures.principalSignature.mode, "default");
  assert.equal((await handlers.refreshGroupLayout({ auth, data: { requestId: defaultRequest.requestId, groupId: "g1" } })).changed, false);
  const existingFolios = await db.collection("generatedCertificates").where("requestId", "==", defaultRequest.requestId).get();
  assert.deepEqual(existingFolios.docs.map((doc) => doc.get("folio")).sort(), defaultFolios.assigned.map((item) => item.folio).sort());

  // El slot sin categoría (principal) conserva el comportamiento histórico y el configurado acepta reception_manager.
  const submitted = await handlers.submit({
    auth,
    data: {
      draft: withSigners("borrador-recepcion", {
        principalSignature: { mode: "registered", signerId: "principal-1" },
        teacherSignature: { mode: "registered", signerId: "rec-1" },
      }),
    },
  });
  const groupRef = db.collection("printRequests").doc(submitted.requestId).collection("certificateGroups").doc("g1");
  const snapshot = (await groupRef.get()).data();
  assert.deepEqual(snapshot.template.signatureSlotCategories, { teacherSignature: "reception_manager" });
  assert.equal(snapshot.signatures.principalSignature.name, "Paula Directora");
  const frozen = snapshot.signatures.teacherSignature;
  assert.equal(frozen.name, "Ana Recepción");
  assert.equal(frozen.role, "Encargado de recepción");
  assert.equal(frozen.signerId, "rec-1");
  assert.ok(frozen.signatureStoragePath);
  const frozenBytes = Buffer.from(storedFiles.get(frozen.signatureStoragePath));
  assert.equal(frozenBytes.toString("base64"), PNG.split(",")[1]);

  // Editar el firmante y el slot después no altera lo ya emitido: nombre, cargo e imagen quedan congelados.
  await db.collection("certificateSigners").doc("rec-1").update({
    name: "Nombre Nuevo", role: "Otro cargo", type: "Teacher", signatureDataUrl: PNG_ALTERADA,
  });
  await db.collection("certificateTemplates").doc("tpl-recepcion").update({ signatureSlotCategories: { teacherSignature: "Principal" } });
  assert.deepEqual((await groupRef.get()).data().signatures.teacherSignature, frozen);
  assert.equal(Buffer.from(storedFiles.get(frozen.signatureStoragePath)).toString("base64"), PNG.split(",")[1]);
  const refreshed = await handlers.refreshGroupLayout({ auth, data: { requestId: submitted.requestId, groupId: "g1" } });
  assert.ok(refreshed);
  assert.deepEqual((await groupRef.get()).data().signatures.teacherSignature, frozen);

  // Los folios se siguen asignando con firmas de la categoría nueva.
  const folios = await handlers.generateFolios({ auth, data: { requestId: submitted.requestId } });
  assert.equal(folios.assigned.length, 2);
  assert.equal(new Set(folios.assigned.map((item) => item.folio)).size, 2);
  assert.equal((await db.collection("generatedCertificates").where("requestId", "==", submitted.requestId).get()).size, 2);
});
